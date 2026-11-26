import { existsSync } from "node:fs";
import { readFile, rm } from "node:fs/promises";
import { availableParallelism } from "node:os";
import { basename, dirname, isAbsolute, join, relative } from "node:path";
import { LANGUAGES } from "@shared/languages";
import type { LanguageCode } from "@shared/languages";
import { WhisperOutputSchema } from "@shared/schemas";
import type { WhisperOutput, Word } from "@shared/schemas";
import { TranscribeError } from "../ai/transcribeError";
import type { Transcriber } from "../ai/types";
import { runTool } from "./process";

type RunTool = typeof runTool;

type WhisperArgsInput = {
  model: string; // as whisper-cli should see it: relative to the chunk folder when possible (R11)
  input: string; // file name inside the working directory
  outBase: string; // whisper-cli appends ".json"
  language: LanguageCode;
  prompt?: string;
  threads: number;
};

type WhisperDeps = {
  bin: string;
  model: string; // name for provenance and messages, e.g. "large-v3-turbo"
  modelPath: string;
  threads?: number;
  run?: RunTool; // tests fake whisper-cli
};

const SPECIAL_TOKEN = /^\[_.*\]$/; // [_BEG_], [_TT_150]: timing and control tokens, not text
const HAS_CONTENT = /[\p{L}\p{M}\p{N}]/u;
const PROGRESS_LINE = /progress\s*=\s*(\d+)\s*%/;
const SPACE = 0x20;
// a file name that can't exist; whisper-cli echoes it back in its "input file not found" error
const PROBE_NAME = "clipper-utf8-probe-কখ.wav";

function whisperModelPath(modelsDir: string, model: string) {
  return join(modelsDir, `ggml-${model}.bin`);
}

function isAscii(text: string) {
  return /^[\x20-\x7e]*$/.test(text);
}

// SPEC-040: full JSON (per-token bytes, times, probabilities); -np keeps stdout quiet, -pp prints progress on stderr
function whisperArgs(input: WhisperArgsInput) {
  return [
    "-m", input.model,
    "-f", input.input,
    "-l", LANGUAGES[input.language].whisperCode, // R1: never auto-detect
    "-t", String(input.threads),
    "-ojf",
    "-of", input.outBase,
    "-np",
    "-pp",
    ...(input.prompt ? ["--prompt", input.prompt] : []), // R2
  ];
}

// R6: whisper-cli writes token text as raw bytes, even half a UTF-8 character. latin1 maps every byte to
// one char, so JSON.parse can't corrupt them; control bytes are blanked (whisper-cli doesn't escape them)
function parseWhisperJson(bytes: Buffer): WhisperOutput {
  const text = bytes.toString("latin1").replace(/[\u0000-\u001f]/g, " ");
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new TranscribeError("failed", "whisper-cli wrote output Clipper can't read");
  }
  const parsed = WhisperOutputSchema.safeParse(json);
  if (!parsed.success) throw new TranscribeError("failed", "whisper-cli wrote output Clipper can't read");
  return parsed.data;
}

type Draft = { bytes: Buffer[]; s: number; e: number; p: number[] };

function mean(values: number[]) {
  if (values.length === 0) return undefined;
  const average = values.reduce((sum, value) => sum + value, 0) / values.length;
  return Math.min(1, Math.max(0, Math.round(average * 1000) / 1000));
}

// R6: a token starting with a space starts a word; bytes are joined first and decoded once per word
function tokensToWords(output: WhisperOutput): Word[] {
  const decoder = new TextDecoder("utf-8");
  const words: Word[] = [];
  let carry = ""; // punctuation with no word before it waits for the next word

  function flush(draft: Draft) {
    const text = decoder.decode(Buffer.concat(draft.bytes)).trim();
    if (text === "") return;
    const previous = words.at(-1);
    if (!HAS_CONTENT.test(text)) {
      // " ।" or " ," as its own token belongs to the word before it
      if (previous) {
        previous.w += text;
        previous.e = Math.max(previous.e, draft.e);
      } else {
        carry += text;
      }
      return;
    }
    const p = mean(draft.p);
    words.push({ w: carry + text, s: draft.s, e: draft.e, ...(p === undefined ? {} : { p }) });
    carry = "";
  }

  for (const segment of output.transcription) {
    let draft: Draft | undefined;
    for (const token of segment.tokens) {
      if (SPECIAL_TOKEN.test(token.text)) continue;
      const bytes = Buffer.from(token.text, "latin1");
      if (bytes.length === 0) continue;
      const s = token.offsets.from / 1000;
      const e = token.offsets.to / 1000;
      const p = token.p === undefined ? [] : [token.p];
      if (!draft || bytes[0] === SPACE) {
        if (draft) flush(draft);
        draft = { bytes: [bytes], s, e, p };
      } else {
        draft.bytes.push(bytes);
        draft.e = Math.max(draft.e, e);
        draft.p.push(...p);
      }
    }
    if (draft) flush(draft);
  }
  return words;
}

// R11: whisper-cli 1.9.5 reads arguments in the ANSI code page unless its manifest asks for UTF-8
async function argsTakeUtf8(bin: string, run: RunTool, signal: AbortSignal) {
  const result = await run(bin, ["-f", PROBE_NAME], { signal, stderrLimit: 4000 });
  return result.stderr.includes(PROBE_NAME);
}

// R11: the model path relative to the chunk folder, unless that still leaves letters whisper-cli can't read
function modelArgument(modelPath: string, cwd: string, utf8: boolean) {
  if (utf8 || isAscii(modelPath)) return modelPath;
  const fromCwd = relative(cwd, modelPath);
  if (!isAbsolute(fromCwd) && isAscii(fromCwd)) return fromCwd;
  throw new TranscribeError(
    "failed",
    "whisper-cli can't open the model because its folder path has letters it can't read. Move the models folder to a path with English letters only.",
  );
}

// the last stderr lines say why whisper-cli stopped; the model path may name the user's folder (SPEC-020 R9)
function lastLines(stderr: string, modelPath: string) {
  const lines = stderr.trim().split(/\r?\n/).slice(-3).join(" | ");
  return lines.split(modelPath).join("<model>").split(modelPath.replaceAll("\\", "/")).join("<model>");
}

// SPEC-040: local transcription with whisper.cpp, one chunk at a time
function createWhisperTranscriber(deps: WhisperDeps): Transcriber {
  const run = deps.run ?? runTool;
  const threads = deps.threads ?? Math.max(1, Math.min(8, availableParallelism()));
  let utf8: boolean | undefined;

  return {
    id: "whisper-local",
    model: deps.model,
    maxParallel: 1,
    async transcribeChunk({ wavPath, language, prompt, signal, onProgress }) {
      if (!existsSync(deps.modelPath)) throw new TranscribeError("model-missing", `Download the ${deps.model} model in Settings`);
      utf8 ??= await argsTakeUtf8(deps.bin, run, signal);

      const warnings: string[] = [];
      const cwd = dirname(wavPath);
      const input = basename(wavPath);
      let usedPrompt = prompt;
      if (prompt && !utf8 && !isAscii(prompt)) {
        usedPrompt = undefined;
        warnings.push(`whisper-cli on this PC can't receive ${LANGUAGES[language].name} text in its arguments, so the punctuation hint was skipped (SPEC-040 R11).`);
      }
      const outBase = `${input}.whisper`;
      const outFile = join(cwd, `${outBase}.json`);
      const args = whisperArgs({ model: modelArgument(deps.modelPath, cwd, utf8), input, outBase, language, prompt: usedPrompt, threads });

      try {
        // a crash is retried once (SPEC-040 Errors)
        for (let attempt = 1; ; attempt += 1) {
          const result = await run(deps.bin, args, {
            signal,
            cwd,
            onStdoutLine: () => {}, // the plain-text transcript; we read the JSON file instead
            onStderrLine: (line) => {
              const match = PROGRESS_LINE.exec(line);
              if (match) onProgress(Number(match[1]) / 100);
            },
          });
          if (result.exitCode === 0) break;
          if (attempt === 2) {
            throw new TranscribeError("failed", `whisper-cli stopped twice on this part of the audio (exit code ${result.exitCode}): ${lastLines(result.stderr, deps.modelPath)}`);
          }
        }
        const bytes = await readFile(outFile).catch(() => {
          throw new TranscribeError("failed", "whisper-cli finished without writing its output");
        });
        return { words: tokensToWords(parseWhisperJson(bytes)), warnings };
      } finally {
        await rm(outFile, { force: true });
      }
    },
  };
}

export { createWhisperTranscriber, parseWhisperJson, PROBE_NAME, tokensToWords, whisperArgs, whisperModelPath };
export type { WhisperDeps };
