// SPEC-180: what to evaluate (fixtures/eval/matrix.json) and which fixture videos exist.
import { stat } from "node:fs/promises";
import { join } from "node:path";
import { isLanguageCode, LANGUAGE_CODES } from "@shared/languages";
import type { LanguageCode } from "@shared/languages";
import { EvalMatrixSchema } from "@shared/schemas";
import type { EvalMatrixEntrySchema } from "@shared/schemas";
import type { z } from "zod";
import { parseClipArgs } from "../cli/args";

// the evaluation set in fixtures/README.md, five per language
const EVAL_FIXTURES = ["monologue", "podcast", "noisy", "code-mixed", "lecture-music"] as const;

type Fixture = { language: LanguageCode; name: string; video: string; reference?: string };
type MatrixEntry = { args: string[]; prompt: boolean; label: string; slug: string };
type Matrix = { transcribers: MatrixEntry[]; clipTranscriber?: MatrixEntry; clipArgs: string[]; llms: MatrixEntry[] };

// each list may only carry its own CLI options; the eval sets --lang, --to, --project and the rest itself
const TRANSCRIBER_OPTIONS = ["--transcriber", "--whisper-model", "--transcribe-url", "--transcribe-model"];
const LLM_OPTIONS = ["--llm", "--llm-url", "--context"];
const CLIP_OPTIONS = ["--clips", "--min", "--max", "--preset"];

function slugify(text: string) {
  return text.toLowerCase().replace(/[^a-z0-9]+/gu, "-").replace(/^-|-$/gu, "").slice(0, 60);
}

// the CLI's parser checks the values, so the matrix can't hold what `npm run clip` would refuse
function checkArgs(where: string, args: string[], allowed: string[]) {
  const options = args.filter((arg) => arg.startsWith("--")).map((arg) => arg.split("=")[0] ?? arg);
  const wrong = options.find((option) => !allowed.includes(option));
  if (wrong) throw new Error(`${where}: ${wrong} is not allowed here (use: ${allowed.join(", ")}).`);
  const parsed = parseClipArgs(["fixture.mp4", "--lang", "en", ...args]);
  if (parsed.kind === "error") throw new Error(`${where}: ${parsed.message}`);
  if (parsed.kind !== "run") throw new Error(`${where}: not a list of options.`);
  return parsed.args;
}

function toEntry(entry: z.infer<typeof EvalMatrixEntrySchema>, prefix: string, index: number): MatrixEntry {
  const label = entry.label ?? `${entry.args.join(" ")}${entry.prompt ? "" : " (no prompt)"}`;
  return { args: entry.args, prompt: entry.prompt, label, slug: `${prefix}${index + 1}-${slugify(label)}` };
}

function parseMatrix(json: unknown): Matrix {
  const matrix = EvalMatrixSchema.parse(json);
  matrix.transcribers.forEach((entry, index) => checkArgs(`transcribers[${index}]`, entry.args, TRANSCRIBER_OPTIONS));
  if (matrix.clipTranscriber) checkArgs("clipTranscriber", matrix.clipTranscriber.args, TRANSCRIBER_OPTIONS);
  checkArgs("clipArgs", matrix.clipArgs, CLIP_OPTIONS);
  matrix.llms.forEach((entry, index) => {
    if (!checkArgs(`llms[${index}]`, entry.args, LLM_OPTIONS).llm) throw new Error(`llms[${index}]: needs --llm <kind:model>.`);
  });
  return {
    transcribers: matrix.transcribers.map((entry, index) => toEntry(entry, "t", index)),
    ...(matrix.clipTranscriber ? { clipTranscriber: toEntry(matrix.clipTranscriber, "c", 0) } : {}),
    clipArgs: matrix.clipArgs,
    llms: matrix.llms.map((entry, index) => toEntry(entry, "l", index)),
  };
}

async function isFile(path: string) {
  return (await stat(path).catch(() => undefined))?.isFile() ?? false;
}

// fixtures/<lang>/<name>.mp4 (+ <name>.reference.txt); absent ones are listed so the report says so
async function findFixtures(fixturesDir: string, languages: readonly LanguageCode[] = LANGUAGE_CODES) {
  const found: Fixture[] = [];
  const missing: string[] = [];
  for (const language of languages) {
    for (const name of EVAL_FIXTURES) {
      const video = join(fixturesDir, language, `${name}.mp4`);
      if (!(await isFile(video))) {
        missing.push(`${language}/${name}.mp4`);
        continue;
      }
      const reference = join(fixturesDir, language, `${name}.reference.txt`);
      found.push({ language, name, video, ...((await isFile(reference)) ? { reference } : {}) });
    }
  }
  return { found, missing };
}

// --lang en or --lang en,hi: run the eval one language at a time
function parseLanguages(value: string | undefined): LanguageCode[] {
  if (value === undefined) return [...LANGUAGE_CODES];
  const codes = value.split(",").map((code) => code.trim());
  const wrong = codes.find((code) => !isLanguageCode(code));
  if (wrong !== undefined) throw new Error(`--lang: "${wrong}" is not one of ${LANGUAGE_CODES.join(", ")}.`);
  return LANGUAGE_CODES.filter((code) => codes.includes(code));
}

// a subset writes its own results files, so an en-only run never overwrites the full table
function resultsSuffix(languages: readonly LanguageCode[]) {
  return languages.length === LANGUAGE_CODES.length ? "" : `-${languages.join("-")}`;
}

export { EVAL_FIXTURES, findFixtures, parseLanguages, parseMatrix, resultsSuffix };
export type { Fixture, Matrix, MatrixEntry };
