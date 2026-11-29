import { mkdir, rm } from "node:fs/promises";
import { checkTranscriptScript, LANGUAGES } from "@shared/languages";
import { LoudnessSchema, ProbeSchema, TranscribeChunkSchema, TranscriptSchema } from "@shared/schemas";
import type { Word } from "@shared/schemas";
import { isTranscribeError, TranscribeError } from "../../ai/transcribeError";
import type { Transcriber } from "../../ai/types";
import { readJsonFile, writeJsonAtomic } from "../project";
import type { Stage, StageContext } from "../stage";
import { chunkLabel, planChunks, splitPoint } from "./chunks";
import type { ChunkPlan } from "./chunks";
import { cleanTranscript, formatTime } from "./clean";
import { sliceWav } from "./wav";

type TranscribeDeps = { transcriber: Transcriber };

type Piece = { label: string; start: number; end: number };
type PieceResult = { words: Word[]; warnings: string[] };

const MIN_SPLIT_SEC = 60; // SPEC-040 Errors: a 413 on a shorter piece fails

const MESSAGES = {
  noIngest: "The ingest results are missing or damaged. Run ingest again (--force ingest).",
  noSpeech: "No speech was found in this video.",
  wrongScript: (language: string, reason: string) => `The transcript doesn't look like ${language}. Check the project language. (${reason})`,
};

// SPEC-040 R5: at most `limit` at once; the first failure cancels the rest and is what gets thrown
async function runPool<T>(items: T[], limit: number, signal: AbortSignal, work: (item: T, signal: AbortSignal) => Promise<void>) {
  const controller = new AbortController();
  const forward = () => controller.abort(signal.reason);
  signal.addEventListener("abort", forward, { once: true });
  let next = 0;
  let failure: { error: unknown } | undefined;
  async function worker() {
    while (!failure && next < items.length) {
      const item = items[next] as T;
      next += 1;
      try {
        await work(item, controller.signal);
      } catch (error) {
        failure ??= { error };
        controller.abort(error);
      }
    }
  }
  try {
    await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
  } finally {
    signal.removeEventListener("abort", forward);
  }
  if (failure) throw failure.error;
}

async function runTranscribe(deps: TranscribeDeps, ctx: StageContext) {
  const { dir, project, log, inputHash } = ctx;
  const { transcriber } = deps;
  const language = project.language;
  const info = LANGUAGES[language];

  const probe = await readJsonFile(dir.probe, ProbeSchema, log);
  const loudness = await readJsonFile(dir.loudness, LoudnessSchema, log);
  if (!probe || !loudness) throw new Error(MESSAGES.noIngest);
  const { durationSec } = probe;
  const { dbfs } = loudness;

  const plan = planChunks(durationSec, dbfs);
  await mkdir(dir.transcribeChunks, { recursive: true });

  // R4: chunks finished by an earlier, interrupted run of this exact input are reused
  const results: Array<PieceResult | undefined> = await Promise.all(
    plan.map(async (chunk) => {
      const cached = await readJsonFile(dir.transcribeChunk(chunk.index), TranscribeChunkSchema, log);
      const valid = cached && cached.inputHash === inputHash && cached.start === chunk.start && cached.end === chunk.end;
      return valid ? { words: cached.words, warnings: cached.warnings } : undefined;
    }),
  );
  const todo = plan.filter((_chunk, index) => results[index] === undefined);
  if (todo.length < plan.length) log.info(`Reusing ${plan.length - todo.length} of ${plan.length} transcribed chunks`);
  log.info(`Transcribing ${todo.length} chunk${todo.length === 1 ? "" : "s"} with ${transcriber.id} (${transcriber.model})`);

  const fractions: number[] = plan.map((_chunk, index) => (results[index] ? 1 : 0));
  function report() {
    const done = plan.reduce((sum, chunk, index) => sum + (fractions[index] ?? 0) * (chunk.end - chunk.start), 0);
    const finished = fractions.filter((fraction) => fraction === 1).length;
    ctx.progress(done / durationSec, `chunk ${Math.min(finished + 1, plan.length)}/${plan.length}`);
  }
  report();

  // one slice through the transcriber; a 413 splits it in its quietest point near the middle and retries the halves
  async function transcribePiece(piece: Piece, signal: AbortSignal, onProgress: (fraction: number) => void): Promise<PieceResult> {
    const wavPath = dir.transcribeAudio(piece.label);
    let result: PieceResult | undefined;
    try {
      await sliceWav(dir.audio, wavPath, { startSec: piece.start, endSec: piece.end, signal });
      result = await transcriber.transcribeChunk({ wavPath, language, prompt: info.whisperPrompt, signal, onProgress });
    } catch (error) {
      if (!isTranscribeError(error, "too-large")) throw error;
    } finally {
      await rm(wavPath, { force: true });
    }
    if (result) {
      return { words: result.words.map((word) => ({ ...word, s: word.s + piece.start, e: word.e + piece.start })), warnings: result.warnings };
    }

    const length = piece.end - piece.start;
    if (length < MIN_SPLIT_SEC) throw new TranscribeError("failed", `${transcriber.id} rejects even ${Math.round(length)} s of audio as too large`);
    const cut = splitPoint(dbfs, piece.start, piece.end);
    log.warn(`${transcriber.id} said chunk ${piece.label} is too large; splitting it at ${formatTime(cut)}`);
    const firstShare = (cut - piece.start) / length;
    const first = await transcribePiece({ label: `${piece.label}a`, start: piece.start, end: cut }, signal, (fraction) => onProgress(fraction * firstShare));
    const second = await transcribePiece({ label: `${piece.label}b`, start: cut, end: piece.end }, signal, (fraction) => onProgress(firstShare + fraction * (1 - firstShare)));
    return { words: [...first.words, ...second.words], warnings: [...first.warnings, ...second.warnings] };
  }

  async function transcribeChunk(chunk: ChunkPlan, signal: AbortSignal) {
    const position = chunk.index - 1;
    const label = chunkLabel(chunk.index);
    const result = await transcribePiece({ label, start: chunk.start, end: chunk.end }, signal, (fraction) => {
      fractions[position] = Math.min(0.99, Math.max(fractions[position] ?? 0, fraction));
      report();
    });
    await writeJsonAtomic(dir.transcribeChunk(chunk.index), TranscribeChunkSchema.parse({ schemaVersion: 1, inputHash, start: chunk.start, end: chunk.end, ...result }));
    results[position] = result;
    fractions[position] = 1;
    report();
  }

  await runPool(todo, transcriber.maxParallel, ctx.signal, transcribeChunk);

  const finished = results.map((result) => result ?? { words: [], warnings: [] });
  const cleaned = cleanTranscript({ chunks: finished, language, dbfs, durationSec });
  log.info(`Transcript: ${cleaned.words.length} words; dropped ${cleaned.stats.silent} in silence and ${cleaned.stats.fillers} filler words`);

  // R10: a wrong-looking script warns; the job goes on
  const fullText = cleaned.words.map((word) => word.w).join(" ");
  const scriptCheck = cleaned.words.length === 0 ? { ok: false as const, reason: "No words were transcribed" } : checkTranscriptScript(fullText, language);
  const warnings = [...new Set([...finished.flatMap((result) => result.warnings), ...cleaned.warnings])];
  if (cleaned.words.length === 0) warnings.push(MESSAGES.noSpeech);
  else if (!scriptCheck.ok) warnings.push(MESSAGES.wrongScript(info.name, scriptCheck.reason));
  for (const warning of warnings) log.warn(warning);

  const transcript = TranscriptSchema.parse({
    schemaVersion: 1,
    language,
    provider: transcriber.id,
    model: transcriber.model,
    durationSec,
    words: cleaned.words,
    scriptCheck,
    warnings,
  });
  await writeJsonAtomic(dir.transcript, transcript);
  // R4: so --force transcribe really reruns; retries because Windows Defender briefly locks freshly written files (EBUSY)
  await rm(dir.transcribeChunks, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  return { outputs: [dir.transcript] };
}

// SPEC-040: timed words in the project language, chunked, resumable and cleaned of Whisper's garbage
function createTranscribeStage(deps: TranscribeDeps): Stage {
  return {
    name: "transcribe",
    version: 1,
    perClip: false,
    readsSource: false,
    settingsKey: (project) => ({
      language: project.language,
      provider: deps.transcriber.id,
      model: deps.transcriber.model,
      prompt: LANGUAGES[project.language].whisperPrompt,
    }),
    run: (ctx) => runTranscribe(deps, ctx),
  };
}

export { createTranscribeStage, MESSAGES };
export type { TranscribeDeps };
