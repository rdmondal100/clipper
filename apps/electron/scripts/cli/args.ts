// SPEC-160: command-line arguments for `npm run clip`. Pure: no file system, no process.
import { parseArgs } from "node:util";
import { isLanguageCode, LANGUAGE_CODES, WHISPER_MODELS } from "@shared/languages";
import type { LanguageCode, WhisperModel } from "@shared/languages";
import { PresetIdSchema, StageNameSchema } from "@shared/schemas";
import type { LlmProviderConfig, Project, StageName } from "@shared/schemas";

type TranscriberKind = "whisper-local" | "openai-compatible-transcription";
type LlmKind = LlmProviderConfig["kind"];

// SPEC-110: what --llm, --llm-url and --context describe; run.ts turns it into a provider config
type LlmChoice = { kind: LlmKind; model: string; baseUrl?: string; contextTokens: number };

// a new project from a video, or an existing one (its language and settings live in project.json)
type ClipTarget =
  | { kind: "new"; video: string; language: LanguageCode; settings: Project["settings"] }
  | { kind: "existing"; projectId: string; language?: LanguageCode }; // language: only checked

type ClipArgs = {
  target: ClipTarget;
  projectsDir?: string; // as typed; undefined → apps/electron/.projects
  to?: StageName;
  force: StageName[];
  transcriber: TranscriberKind;
  whisperModel?: WhisperModel; // undefined: the language registry's recommendation
  transcribeUrl: string; // openai-compatible-transcription only
  transcribeModel: string;
  llm?: LlmChoice; // undefined: none given; a stage that needs one stops the run first (SPEC-160 R4)
  replayLlm?: string; // R7: folder of recorded LLM answers, as typed
  json: boolean;
};

type ParsedArgs = { kind: "help" } | { kind: "run"; args: ClipArgs } | { kind: "error"; message: string };

const DEFAULT_SETTINGS: Project["settings"] = {
  clipCount: 10,
  minSec: 20,
  maxSec: 60,
  presets: ["youtube-shorts"],
};

const TRANSCRIBERS: readonly TranscriberKind[] = ["whisper-local", "openai-compatible-transcription"];
// Groq's OpenAI-compatible endpoint: fast, supports bn/hi and word timestamps
const DEFAULT_TRANSCRIBE_URL = "https://api.groq.com/openai/v1";
const DEFAULT_TRANSCRIBE_MODEL = "whisper-large-v3";
const SETTING_OPTIONS = ["clips", "min", "max", "preset", "caption-style"] as const;
const LLM_KINDS: readonly LlmKind[] = ["ollama", "openai-compatible", "anthropic", "openai", "google"];
const DEFAULT_OLLAMA_URL = "http://localhost:11434";
// Ollama's own default context is small and silently cuts prompts (SPEC-110 R2); cloud models take far more
const DEFAULT_LOCAL_CONTEXT = 8192;
const DEFAULT_CLOUD_CONTEXT = 128_000;

const USAGE = `Usage: npm run clip -- <video> --lang ${LANGUAGE_CODES.join("|")} [options]
       npm run clip -- --project <id> [options]

  --projects-dir <dir>   default ./.projects (inside apps/electron)
  --project <id>         reuse an existing project instead of creating one
  --to <stage>           stop after this stage (e.g. --to transcribe)
  --force <a,b>          rerun these stages
  --clips <n>            default ${DEFAULT_SETTINGS.clipCount} (new projects only)
  --min <sec>            default ${DEFAULT_SETTINGS.minSec} (new projects only)
  --max <sec>            default ${DEFAULT_SETTINGS.maxSec} (new projects only)
  --preset <a,b>         default ${DEFAULT_SETTINGS.presets.join(",")} (new projects only)
  --caption-style <id>   clean | bold-pop | boxed (resources/caption-styles.json; new projects only)
  --llm <kind:model>     ${LLM_KINDS.join(" | ")}, e.g. ollama:<model>
                         keys: CLIPPER_ANTHROPIC_KEY, CLIPPER_OPENAI_KEY, CLIPPER_GOOGLE_KEY,
                         CLIPPER_OPENAI_COMPAT_KEY (optional)
  --llm-url <url>        ollama (default ${DEFAULT_OLLAMA_URL}) or openai-compatible (required)
  --context <tokens>     LLM context size, default ${DEFAULT_LOCAL_CONTEXT} local / ${DEFAULT_CLOUD_CONTEXT} cloud
  --transcriber <kind>   ${TRANSCRIBERS.join(" | ")} (default whisper-local)
  --whisper-model <name> ${WHISPER_MODELS.join(" | ")}; default from the language registry
  --transcribe-url <url> cloud transcription base URL, default ${DEFAULT_TRANSCRIBE_URL}
  --transcribe-model <m> cloud transcription model, default ${DEFAULT_TRANSCRIBE_MODEL}
                         (the key comes from CLIPPER_TRANSCRIBE_KEY)
  --replay-llm <dir>     replay recorded LLM answers; with --llm, record the missing ones
  --json                 JSON lines instead of text

Exit codes: 0 done, 1 a stage failed, 2 bad arguments or missing binaries, 130 cancelled.`;

const OPTIONS = {
  lang: { type: "string" },
  "projects-dir": { type: "string" },
  project: { type: "string" },
  to: { type: "string" },
  force: { type: "string" },
  clips: { type: "string" },
  min: { type: "string" },
  max: { type: "string" },
  preset: { type: "string" },
  "caption-style": { type: "string" },
  llm: { type: "string" },
  "llm-url": { type: "string" },
  context: { type: "string" },
  transcriber: { type: "string" },
  "whisper-model": { type: "string" },
  "transcribe-url": { type: "string" },
  "transcribe-model": { type: "string" },
  "replay-llm": { type: "string" },
  json: { type: "boolean", default: false },
  help: { type: "boolean", short: "h", default: false },
} as const;

class ArgError extends Error {}

// "a, b,,a" → ["a", "b"], each checked against `allowed`
function parseList<T extends string>(option: string, value: string, allowed: readonly T[]): T[] {
  const items = [...new Set(value.split(",").map((item) => item.trim()).filter(Boolean))];
  if (items.length === 0) throw new ArgError(`--${option} needs at least one value: ${allowed.join(", ")}.`);
  const unknown = items.filter((item) => !(allowed as readonly string[]).includes(item));
  if (unknown.length > 0) throw new ArgError(`Unknown --${option} value "${unknown.join(", ")}". Use: ${allowed.join(", ")}.`);
  return items as T[];
}

function parseOne<T extends string>(option: string, value: string, allowed: readonly T[]): T {
  const item = value.trim();
  if (!(allowed as readonly string[]).includes(item)) throw new ArgError(`Unknown --${option} value "${value}". Use one of: ${allowed.join(", ")}.`);
  return item as T;
}

function parseUrl(option: string, value: string, example: string) {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new ArgError(`--${option} must be a full URL like ${example}, got "${value}".`);
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new ArgError(`--${option} must start with https:// or http://, got "${value}".`);
  return value;
}

// SPEC-110 R9: --llm kind:model; Ollama model names have colons too, so split at the first one
function parseLlm(values: { llm?: string; "llm-url"?: string; context?: string }): LlmChoice | undefined {
  if (values.llm === undefined) {
    const given = (["llm-url", "context"] as const).find((option) => values[option] !== undefined);
    if (given) throw new ArgError(`--${given} only applies with --llm.`);
    return undefined;
  }
  const at = values.llm.indexOf(":");
  const kind = (at < 0 ? values.llm : values.llm.slice(0, at)).trim();
  const model = at < 0 ? "" : values.llm.slice(at + 1).trim();
  if (at >= 0 && !(LLM_KINDS as readonly string[]).includes(kind)) {
    throw new ArgError(`Unknown --llm kind "${kind}". Use one of: ${LLM_KINDS.join(", ")} (as kind:model).`);
  }
  if (model === "") throw new ArgError(`--llm needs kind:model, e.g. ollama:<model>; got "${values.llm}".`);
  const llmKind = kind as LlmKind;
  const local = llmKind === "ollama" || llmKind === "openai-compatible";

  let baseUrl: string | undefined;
  if (values["llm-url"] !== undefined) {
    if (!local) throw new ArgError("--llm-url only applies to ollama and openai-compatible.");
    baseUrl = parseUrl("llm-url", values["llm-url"], DEFAULT_OLLAMA_URL);
  } else if (llmKind === "ollama") {
    baseUrl = DEFAULT_OLLAMA_URL;
  } else if (llmKind === "openai-compatible") {
    throw new ArgError("--llm-url is required for openai-compatible, e.g. http://localhost:1234/v1.");
  }

  let contextTokens = local ? DEFAULT_LOCAL_CONTEXT : DEFAULT_CLOUD_CONTEXT;
  if (values.context !== undefined) {
    contextTokens = /^\d+$/.test(values.context) ? Number(values.context) : Number.NaN;
    if (!(contextTokens >= 1)) throw new ArgError(`--context must be a whole number of tokens, got "${values.context}".`);
  }
  return { kind: llmKind, model, ...(baseUrl === undefined ? {} : { baseUrl }), contextTokens };
}

// each transcriber has its own options; giving the other one's is a mistake worth flagging
function parseTranscription(values: { transcriber?: string; "whisper-model"?: string; "transcribe-url"?: string; "transcribe-model"?: string }) {
  const transcriber = values.transcriber === undefined ? "whisper-local" : parseOne("transcriber", values.transcriber, TRANSCRIBERS);
  const local = transcriber === "whisper-local";
  const wrong = local ? (["transcribe-url", "transcribe-model"] as const) : (["whisper-model"] as const);
  const given = wrong.filter((option) => values[option] !== undefined);
  if (given.length > 0) throw new ArgError(`${given.map((option) => `--${option}`).join(", ")} only applies to --transcriber ${local ? "openai-compatible-transcription" : "whisper-local"}.`);
  return {
    transcriber,
    whisperModel: values["whisper-model"] === undefined ? undefined : parseOne("whisper-model", values["whisper-model"], WHISPER_MODELS),
    transcribeUrl: values["transcribe-url"] === undefined ? DEFAULT_TRANSCRIBE_URL : parseUrl("transcribe-url", values["transcribe-url"], DEFAULT_TRANSCRIBE_URL),
    transcribeModel: values["transcribe-model"]?.trim() || DEFAULT_TRANSCRIBE_MODEL,
  };
}

function parseSeconds(option: string, value: string) {
  const seconds = /^\d+(\.\d+)?$/.test(value) ? Number(value) : Number.NaN;
  if (!(seconds > 0)) throw new ArgError(`--${option} must be a number of seconds above 0, got "${value}".`);
  return seconds;
}

function parseClipCount(value: string) {
  const count = /^\d+$/.test(value) ? Number(value) : Number.NaN;
  if (!(count >= 1 && count <= 30)) throw new ArgError(`--clips must be a whole number from 1 to 30, got "${value}".`);
  return count;
}

// SPEC-090 R9: an id from resources/caption-styles.json; an unknown one falls back with a warning at run time
function parseCaptionStyle(value: string) {
  const id = value.trim();
  if (!/^[a-z0-9-]+$/.test(id)) throw new ArgError(`--caption-style takes a style id like bold-pop, clean or boxed, got "${value}".`);
  return id;
}

function parseSettings(values: Partial<Record<(typeof SETTING_OPTIONS)[number], string>>): Project["settings"] {
  const settings = {
    clipCount: values.clips === undefined ? DEFAULT_SETTINGS.clipCount : parseClipCount(values.clips),
    minSec: values.min === undefined ? DEFAULT_SETTINGS.minSec : parseSeconds("min", values.min),
    maxSec: values.max === undefined ? DEFAULT_SETTINGS.maxSec : parseSeconds("max", values.max),
    presets: values.preset === undefined ? DEFAULT_SETTINGS.presets : parseList("preset", values.preset, PresetIdSchema.options),
    ...(values["caption-style"] === undefined ? {} : { captionStyle: parseCaptionStyle(values["caption-style"]) }),
  };
  if (settings.minSec >= settings.maxSec) {
    throw new ArgError(`--min (${settings.minSec}) must be shorter than --max (${settings.maxSec}).`);
  }
  return settings;
}

function parseOrThrow(argv: string[]): ParsedArgs {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, allowPositionals: true, options: OPTIONS });
  } catch (error) {
    throw new ArgError((error as Error).message);
  }
  const { values, positionals } = parsed;
  if (values.help) return { kind: "help" };

  if (positionals.length > 1) {
    throw new ArgError(`Give one video, got ${positionals.length} (put quotes around a path with spaces).`);
  }
  const [video] = positionals;
  const projectId = values.project;
  if (video && projectId) throw new ArgError("Give a video or --project <id>, not both.");

  const lang = values.lang;
  if (lang !== undefined && !isLanguageCode(lang)) {
    throw new ArgError(`Unknown language "${lang}". Use one of ${LANGUAGE_CODES.join(", ")}.`);
  }

  let target: ClipTarget;
  if (projectId) {
    // settings feed the stage hashes, so they are fixed when the project is created
    const settingFlags = SETTING_OPTIONS.filter((option) => values[option] !== undefined);
    if (settingFlags.length > 0) {
      throw new ArgError(`${settingFlags.map((option) => `--${option}`).join(", ")} only apply when creating a project; drop them with --project.`);
    }
    target = { kind: "existing", projectId, language: lang };
  } else if (video) {
    if (lang === undefined) throw new ArgError(`--lang is required: one of ${LANGUAGE_CODES.join(", ")}.`);
    target = { kind: "new", video, language: lang, settings: parseSettings(values) };
  } else {
    throw new ArgError("Give a video file or --project <id>.");
  }

  return {
    kind: "run",
    args: {
      target,
      projectsDir: values["projects-dir"],
      to: values.to === undefined ? undefined : parseOne("to", values.to, StageNameSchema.options),
      force: values.force === undefined ? [] : parseList("force", values.force, StageNameSchema.options),
      ...parseTranscription(values),
      llm: parseLlm(values),
      replayLlm: values["replay-llm"],
      json: values.json,
    },
  };
}

// never throws: bad input becomes { kind: "error" } so the entry point can exit 2 (R4)
function parseClipArgs(argv: string[]): ParsedArgs {
  try {
    return parseOrThrow(argv);
  } catch (error) {
    if (error instanceof ArgError) return { kind: "error", message: error.message };
    throw error;
  }
}

export { DEFAULT_SETTINGS, DEFAULT_TRANSCRIBE_MODEL, DEFAULT_TRANSCRIBE_URL, parseClipArgs, USAGE };
export type { ClipArgs, ClipTarget, LlmChoice, LlmKind, ParsedArgs, TranscriberKind };
