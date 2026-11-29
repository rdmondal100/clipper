import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as WebReadableStream } from "node:stream/web";
import type { WhisperModel } from "@shared/languages";
import { formatGb, WHISPER_MODEL_FILES } from "@shared/whisperModels";
import type { ModelDownloadState, ModelFile } from "@shared/whisperModels";

type DownloaderDeps = {
  modelsDir: string;
  fetch: typeof fetch;
  freeBytes: (dir: string) => Promise<number>;
  onChange: (state: ModelDownloadState) => void;
  files?: Record<WhisperModel, ModelFile>; // tests pass a tiny catalog
  now?: () => number;
};

const SPACE_RESERVE = 200 * 1024 ** 2; // R15: room left for projects and the OS
const PROGRESS_INTERVAL_MS = 250; // R17: at most 4 updates per second

const MESSAGES = {
  damaged: "The download was damaged. Try again.",
  noSpace: (model: WhisperModel, bytes: number) => `Not enough free space: ${model} needs ${formatGb(bytes)} more.`,
  network: (model: WhisperModel, reason: string) =>
    `Couldn't download ${model}: ${reason}. Check your internet connection and try again; it continues where it stopped.`,
};

// a failure whose message is already meant for the user
class DownloadError extends Error {}

async function sizeOf(path: string) {
  try {
    return (await stat(path)).size;
  } catch {
    return 0;
  }
}

async function hashFile(path: string, hash: ReturnType<typeof createHash>) {
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
}

// SPEC-155 R12–R18: resumable, verified whisper model downloads into the models folder
function createModelDownloader(deps: DownloaderDeps) {
  const files = deps.files ?? WHISPER_MODEL_FILES;
  const now = deps.now ?? Date.now;
  const running = new Map<WhisperModel, { done: Promise<ModelDownloadState>; abort: AbortController }>();
  const latest = new Map<WhisperModel, ModelDownloadState>();

  function emit(state: ModelDownloadState) {
    latest.set(state.model, state);
    deps.onChange(state);
  }

  async function download(model: WhisperModel, signal: AbortSignal) {
    const file = files[model];
    const finalPath = join(deps.modelsDir, `ggml-${model}.bin`);
    const partPath = `${finalPath}.part`;
    await mkdir(deps.modelsDir, { recursive: true });

    let have = await sizeOf(partPath);
    if (have >= file.sizeBytes) {
      await rm(partPath, { force: true }); // R13: can't be a prefix of the model
      have = 0;
    }
    const needed = file.sizeBytes - have + SPACE_RESERVE;
    const free = await deps.freeBytes(deps.modelsDir);
    if (free < needed) throw new DownloadError(MESSAGES.noSpace(model, needed - free));

    let response: Response;
    try {
      response = await deps.fetch(file.url, { headers: have > 0 ? { Range: `bytes=${have}-` } : {}, signal });
    } catch (error) {
      if (signal.aborted) throw error;
      throw new DownloadError(MESSAGES.network(model, error instanceof Error ? error.message : String(error)));
    }
    if ((response.status !== 200 && response.status !== 206) || !response.body) {
      throw new DownloadError(MESSAGES.network(model, `the server answered ${response.status}`));
    }

    // R13/R14: a 206 continues the .part (hashed first); anything else starts over
    const hash = createHash("sha256");
    const append = response.status === 206 && have > 0;
    if (append) await hashFile(partPath, hash);
    else have = 0;

    let received = have;
    let lastEmit = -Infinity;
    const progress = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        hash.update(chunk);
        received += chunk.length;
        const time = now();
        if (time - lastEmit >= PROGRESS_INTERVAL_MS) {
          lastEmit = time;
          emit({ model, status: "downloading", receivedBytes: received, totalBytes: file.sizeBytes });
        }
        callback(null, chunk);
      },
    });
    try {
      await pipeline(Readable.fromWeb(response.body as WebReadableStream<Uint8Array>), progress, createWriteStream(partPath, { flags: append ? "a" : "w" }), { signal });
    } catch (error) {
      if (signal.aborted) throw error;
      throw new DownloadError(MESSAGES.network(model, error instanceof Error ? error.message : String(error)));
    }

    emit({ model, status: "verifying" });
    if (received !== file.sizeBytes || hash.digest("hex") !== file.sha256) {
      await rm(partPath, { force: true });
      throw new DownloadError(MESSAGES.damaged);
    }
    await rename(partPath, finalPath); // R12: the final name appears only when verified
  }

  async function run(model: WhisperModel, abort: AbortController): Promise<ModelDownloadState> {
    let state: ModelDownloadState;
    try {
      await download(model, abort.signal);
      state = { model, status: "done" };
    } catch (error) {
      if (abort.signal.aborted) state = { model, status: "cancelled" };
      else state = { model, status: "failed", message: error instanceof DownloadError ? error.message : MESSAGES.network(model, String(error)) };
    }
    running.delete(model);
    emit(state);
    return state;
  }

  // R16: one download per model; a second start joins the running one
  function start(model: WhisperModel): Promise<ModelDownloadState> {
    const current = running.get(model);
    if (current) return current.done;
    const abort = new AbortController();
    const entry = { abort, done: Promise.resolve<ModelDownloadState>({ model, status: "cancelled" }) };
    running.set(model, entry);
    entry.done = run(model, abort);
    return entry.done;
  }

  function cancel(model: WhisperModel) {
    running.get(model)?.abort.abort();
  }

  return { start, cancel, states: () => [...latest.values()], isRunning: (model: WhisperModel) => running.has(model) };
}

type ModelDownloader = ReturnType<typeof createModelDownloader>;

export { createModelDownloader, MESSAGES };
export type { DownloaderDeps, ModelDownloader };
