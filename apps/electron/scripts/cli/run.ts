// SPEC-160: create or open a project, run the same pipeline as the app, report the result.
import { existsSync } from "node:fs";
import { stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { LANGUAGES } from "@shared/languages";
import type { LanguageCode } from "@shared/languages";
import type { Project, StageName } from "@shared/schemas";
import { createReplayAI, createScrubbingLogger, createStructuredAI, createTranscriber, scrubSecrets } from "../../src/main/ai";
import type { LlmProviderConfig, StructuredAI, TranscriptionProviderConfig } from "../../src/main/ai";
import type { Bins } from "../../src/main/media";
import { whisperModelPath } from "../../src/main/media/whisper";
import { createPipeline } from "../../src/main/pipeline";
import type { Pipeline, PipelineDeps } from "../../src/main/pipeline";
import { createProject, projectPaths, readManifest, readProject } from "../../src/main/pipeline/project";
import type { ProjectPaths } from "../../src/main/pipeline/project";
import { readCaptionStyles } from "../../src/main/pipeline/captions/styles";
import { readPresets } from "../../src/main/pipeline/render/presets";
import { stageIndex } from "../../src/main/pipeline/stage";
import { resolveBinDir } from "../bins/binDir";
import type { ClipArgs, ClipTarget, LlmChoice, LlmKind, TranscriberKind } from "./args";
import type { CliResult, Reporter } from "./output";

type CliDeps = {
  appDir: string; // apps/electron: default projects folder and resources
  cwd: string; // where the user typed the command, for relative paths they give
  env: Record<string, string | undefined>;
  signal: AbortSignal;
  reporter: Reporter;
  createPipeline?: (deps: PipelineDeps) => Pipeline; // tests pass fake stages
};

const EXE = process.platform === "win32" ? ".exe" : "";
const MODEL_DOWNLOAD = "https://huggingface.co/ggerganov/whisper.cpp/tree/main";

const BIN_FILES: Record<keyof Bins, string> = {
  ffmpeg: `ffmpeg${EXE}`,
  ffprobe: `ffprobe${EXE}`,
  whisperCli: `whisper-cli${EXE}`,
  ytDlp: `yt-dlp${EXE}`,
};

// SPEC-110 R9: where each provider's key comes from; Ollama takes none
const LLM_KEY_ENV: Record<Exclude<LlmKind, "ollama">, string> = {
  "openai-compatible": "CLIPPER_OPENAI_COMPAT_KEY", // optional: most local servers need none
  anthropic: "CLIPPER_ANTHROPIC_KEY",
  openai: "CLIPPER_OPENAI_KEY",
  google: "CLIPPER_GOOGLE_KEY",
};
const SECRET_ENV = [...Object.values(LLM_KEY_ENV), "CLIPPER_TRANSCRIBE_KEY"];
const LLM_STAGES: readonly StageName[] = ["highlights"]; // the stages that call the LLM (SPEC-060)

// which binaries each stage spawns (SPEC-030, SPEC-040, SPEC-100); add a stage here when it spawns one
function binsForStage(stage: StageName, transcriber: TranscriberKind): (keyof Bins)[] {
  if (stage === "ingest") return ["ffmpeg", "ffprobe"];
  if (stage === "transcribe") return transcriber === "whisper-local" ? ["whisperCli"] : [];
  if (stage === "render") return ["ffmpeg"];
  return [];
}

// R4: registered and not past --to
function reaches(stages: StageName[], args: ClipArgs, stage: StageName) {
  return stages.includes(stage) && (args.to === undefined || stageIndex(stage) <= stageIndex(args.to));
}

// R4: only the binaries this run can reach, so an M0 run with no stages needs none
function missingBins(bins: Bins, stages: StageName[], args: ClipArgs) {
  const needed = new Set(stages.filter((stage) => reaches(stages, args, stage)).flatMap((stage) => binsForStage(stage, args.transcriber)));
  return [...needed].filter((name) => !existsSync(bins[name]));
}

function binsIn(dir: string): Bins {
  return {
    ffmpeg: join(dir, BIN_FILES.ffmpeg),
    ffprobe: join(dir, BIN_FILES.ffprobe),
    whisperCli: join(dir, BIN_FILES.whisperCli),
    ytDlp: join(dir, BIN_FILES.ytDlp),
  };
}

// SPEC-040: the CLI's stand-in for the provider settings the app stores (SPEC-110)
function transcriptionConfig(args: ClipArgs, language: LanguageCode): TranscriptionProviderConfig {
  if (args.transcriber === "whisper-local") {
    return { id: "whisper-local", kind: "whisper-local", model: args.whisperModel ?? LANGUAGES[language].recommendedWhisperModel };
  }
  const label = new URL(args.transcribeUrl).host;
  return { id: `openai-compatible:${label}`, kind: "openai-compatible-transcription", label, baseUrl: args.transcribeUrl, model: args.transcribeModel };
}

// R4: the model file or key transcription needs, checked before a project folder exists
function missingForTranscription(config: TranscriptionProviderConfig, modelsDir: string, env: CliDeps["env"]) {
  if (config.kind === "whisper-local") {
    if (existsSync(whisperModelPath(modelsDir, config.model))) return undefined;
    return `Missing the whisper model ggml-${config.model}.bin in ${modelsDir}. Download it from ${MODEL_DOWNLOAD}, or pick another with --whisper-model.`;
  }
  if (env.CLIPPER_TRANSCRIBE_KEY) return undefined;
  return `Set CLIPPER_TRANSCRIBE_KEY (in the environment or apps/electron/.env.local) to transcribe with ${config.label}.`;
}

// SPEC-110: the CLI's stand-in for the LLM provider the app stores in settings
function llmConfig(choice: LlmChoice): LlmProviderConfig {
  const { model, contextTokens } = choice;
  if (choice.kind === "ollama") return { id: "ollama", kind: "ollama", baseUrl: choice.baseUrl ?? "", model, contextTokens };
  if (choice.kind === "openai-compatible") {
    const label = new URL(choice.baseUrl ?? "").host;
    return { id: `openai-compatible:${label}`, kind: "openai-compatible", label, baseUrl: choice.baseUrl ?? "", model, contextTokens };
  }
  return { id: choice.kind, kind: choice.kind, model, contextTokens };
}

function llmKey(kind: LlmKind, env: CliDeps["env"]) {
  return kind === "ollama" ? undefined : env[LLM_KEY_ENV[kind]] || undefined;
}

// R4: an LLM, and its key for the cloud kinds, checked before a project folder exists; a replay folder can stand in (R7)
function missingForLlm(choice: LlmChoice | undefined, env: CliDeps["env"], replaying: boolean) {
  if (!choice && replaying) return undefined;
  if (!choice) return "Finding clips needs an LLM: add --llm <kind:model>, e.g. --llm ollama:<model> (see --help).";
  if (choice.kind === "ollama" || choice.kind === "openai-compatible" || llmKey(choice.kind, env)) return undefined;
  return `Set ${LLM_KEY_ENV[choice.kind]} (in the environment or apps/electron/.env.local) to use ${choice.kind}.`;
}

// the command that picks this project up again, for failure and cancel messages
function resumeCommand(projectId: string, args: ClipArgs) {
  const dir = args.projectsDir === undefined ? "" : ` --projects-dir "${args.projectsDir}"`;
  return `npm run clip -- --project ${projectId}${dir}`;
}

// R6: only files backed by a manifest record, so leftovers of an older run aren't listed
async function exportedFiles(paths: ProjectPaths, reporter: Reporter) {
  const manifest = await readManifest(paths, reporter.log);
  const outputs = Object.values(manifest.clips).flatMap((records) => records.render?.outputs ?? []);
  return [...new Set(outputs)]
    .filter((output) => output.startsWith("exports/"))
    .sort()
    .map((output) => join(paths.dir, ...output.split("/")));
}

// what the run is about, known before any folder is created: the language decides the default model
type Resolved =
  | { ok: true; language: LanguageCode; existing: { project: Project; dir: string } }
  | { ok: true; language: LanguageCode; video: string; settings: Project["settings"] }
  | { ok: false; message: string };

async function resolveTarget(target: ClipTarget, projectsRoot: string, deps: CliDeps): Promise<Resolved> {
  if (target.kind === "existing") {
    const dir = resolve(projectsRoot, target.projectId);
    let project: Project;
    try {
      project = await readProject(dir, deps.reporter.log);
    } catch {
      return { ok: false, message: `No Clipper project "${target.projectId}" in ${projectsRoot}.` };
    }
    // the language is part of the transcribe hash; changing it is a new project, not a flag
    if (target.language !== undefined && target.language !== project.language) {
      return { ok: false, message: `Project ${project.id} is in "${project.language}", not "${target.language}". Drop --lang or start a new project.` };
    }
    return { ok: true, language: project.language, existing: { project, dir } };
  }

  const video = resolve(deps.cwd, target.video);
  const info = await stat(video).catch(() => undefined);
  if (!info?.isFile()) return { ok: false, message: `Video not found: ${video}` };
  return { ok: true, language: target.language, video, settings: target.settings };
}

function badArgs(reporter: Reporter, message: string) {
  const result: CliResult = { exitCode: 2, message };
  reporter.result(result);
  return result.exitCode;
}

// returns the exit code (R4); throws only on unexpected errors, which the entry point turns into 1
async function runClip(args: ClipArgs, deps: CliDeps): Promise<number> {
  const { reporter, signal } = deps;
  const binDir = resolveBinDir(deps);
  const bins = binsIn(binDir);
  const modelsDir = join(deps.appDir, "resources", "models");
  const projectsRoot = args.projectsDir === undefined ? join(deps.appDir, ".projects") : resolve(deps.cwd, args.projectsDir);

  const resolved = await resolveTarget(args.target, projectsRoot, deps);
  if (!resolved.ok) return badArgs(reporter, resolved.message);

  // SPEC-110 R6: whatever a stage logs, no key reaches the terminal
  const secrets = () => SECRET_ENV.map((name) => deps.env[name]);
  const log = createScrubbingLogger(reporter.log, secrets);
  const transcription = transcriptionConfig(args, resolved.language);
  // a missing file leaves the list empty; captions then says which file to check
  const presets = await readPresets(join(deps.appDir, "resources", "presets.json"), log);
  const captionStyles = await readCaptionStyles(join(deps.appDir, "resources", "caption-styles.json"), log); // SPEC-090 R8
  let ai: StructuredAI | undefined = args.llm ? createStructuredAI(llmConfig(args.llm), { key: llmKey(args.llm.kind, deps.env), log }) : undefined;
  if (args.replayLlm !== undefined) {
    try {
      ai = await createReplayAI(resolve(deps.cwd, args.replayLlm), ai);
    } catch (error) {
      return badArgs(reporter, error instanceof Error ? error.message : String(error));
    }
  }
  const pipeline = (deps.createPipeline ?? createPipeline)({
    bins,
    fontsDir: join(deps.appDir, "resources", "fonts"),
    modelsDir,
    presets,
    captionStyles,
    ai,
    transcriber: createTranscriber(transcription, { whisperCli: bins.whisperCli, modelsDir, key: deps.env.CLIPPER_TRANSCRIBE_KEY }),
    faceModel: join(deps.appDir, "resources", "face", "face_detection_yunet_2023mar.onnx"), // SPEC-080
    log,
  });

  // checked before a project exists, so a run that can't start leaves no folder behind
  const missing = missingBins(bins, pipeline.stages, args);
  if (missing.length > 0) {
    const files = missing.map((name) => BIN_FILES[name]).join(", ");
    return badArgs(reporter, `Missing ${files} in ${binDir}. Run "npm run check:bins" to see where to get them.`);
  }
  if (reaches(pipeline.stages, args, "transcribe")) {
    const problem = missingForTranscription(transcription, modelsDir, deps.env);
    if (problem) return badArgs(reporter, problem);
  }
  if (LLM_STAGES.some((stage) => reaches(pipeline.stages, args, stage))) {
    const problem = missingForLlm(args.llm, deps.env, args.replayLlm !== undefined);
    if (problem) return badArgs(reporter, problem);
  }

  let project: Project;
  let dir: string;
  if ("existing" in resolved) {
    ({ project, dir } = resolved.existing);
  } else {
    const made = await createProject({ root: projectsRoot, sourcePath: resolved.video, language: resolved.language, settings: resolved.settings });
    ({ project } = made);
    dir = made.paths.dir;
  }
  reporter.project({ id: project.id, dir, created: !("existing" in resolved) });

  const resume = resumeCommand(project.id, args);
  if (signal.aborted) {
    reporter.result({ exitCode: 130, projectId: project.id, resume });
    return 130;
  }

  const result = await pipeline.run(dir, {
    to: args.to,
    force: args.force,
    signal,
    onProgress: reporter.progress,
  });

  if (result.ok) {
    const exports = await exportedFiles(projectPaths(dir), reporter);
    reporter.result({ exitCode: 0, projectId: project.id, projectDir: dir, exports });
    return 0;
  }
  if (result.cancelled) {
    reporter.result({ exitCode: 130, projectId: project.id, resume });
    return 130;
  }
  reporter.result({
    exitCode: 1,
    projectId: project.id,
    stage: result.stage,
    ...(result.clipId === undefined ? {} : { clipId: result.clipId }),
    message: scrubSecrets(result.message, secrets()),
    ...(result.sourceMissing ? { sourceMissing: true } : {}),
    resume,
  });
  return 1;
}

export { llmConfig, llmKey, runClip };
export type { CliDeps };
