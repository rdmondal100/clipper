import { randomUUID } from "node:crypto";
import { mkdir, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import type { ImportState, Result } from "@shared/types";
import type { DownloadOptions, DownloadResult, YtDlpErrorKind } from "../media/ytdlp";
import type { Logger } from "../pipeline/log";

// No Electron here: main passes the staging folder, the downloader and the push.
type ImportDeps = {
  stagingRoot: () => string; // <projectsRoot>/.imports, read when an import starts
  download: (options: DownloadOptions) => Promise<DownloadResult>;
  update: () => Promise<{ ok: true; message: string } | { ok: false; detail: string }>;
  onChange: (state: ImportState) => void;
  log: Logger;
  now?: () => number;
  newId?: () => string;
};

// what project:create needs from a finished import
type FinishedImport = { path: string; title: string; url: string; confirmedAt: string };

type Entry = { state: ImportState; dir: string; confirmedAt: string; abort: AbortController };

const PROGRESS_INTERVAL_MS = 250; // R2: at most 4 pushes a second

const MESSAGES: Record<YtDlpErrorKind, string> & Record<"busy" | "updateFailed" | "updated", string> = {
  unsupported: "Clipper can't download from this link. Download the video yourself and pick the file instead.",
  login: "This video needs a login. Download it yourself and pick the file instead.",
  unavailable: "This video is unavailable. Check the link.",
  live: "This is a live stream that hasn't ended. Import it after it ends.",
  network: "Couldn't reach the site. Check your internet connection and try again.",
  diskFull: "Not enough disk space on the projects drive for this video.",
  missing: "The downloader is missing. Reinstall Clipper.",
  extractor: "The downloader couldn't read this page. Sites change often: update the downloader and try again.",
  busy: "Wait for the current download to finish, or cancel it.",
  updateFailed: "Couldn't update the downloader. Check your internet connection and try again.",
  updated: "The downloader is up to date.",
};

// R4: only errors an update might fix offer the button
const CAN_UPDATE = new Set<YtDlpErrorKind>(["extractor"]);

// SPEC-190: one URL import at a time, downloaded into a staging folder until a project takes it
function createImportService(deps: ImportDeps) {
  const now = deps.now ?? Date.now;
  const newId = deps.newId ?? randomUUID;
  let current: Entry | undefined;

  function emit(entry: Entry, state: ImportState) {
    entry.state = state;
    deps.onChange(state);
  }

  async function removeDir(dir: string) {
    await rm(dir, { recursive: true, force: true }).catch((error: unknown) => deps.log.warn("couldn't remove an import folder", String(error)));
  }

  async function run(entry: Entry) {
    const { id, url } = entry.state;
    let title: string | undefined;
    let lastEmit = -Infinity;
    try {
      await mkdir(entry.dir, { recursive: true });
      const result = await deps.download({
        url,
        dir: entry.dir,
        signal: entry.abort.signal,
        onTitle: (text) => {
          title = text;
        },
        onProgress: (progress) => {
          const time = now();
          if (time - lastEmit < PROGRESS_INTERVAL_MS) return;
          lastEmit = time;
          const finishing = progress.fraction !== undefined && progress.fraction >= 0.99;
          emit(entry, finishing ? { id, url, status: "finishing", title } : { id, url, status: "downloading", title, ...progress });
        },
      });
      if (!result.ok) {
        deps.log.warn(`URL import failed (${result.kind})`, result.detail);
        await removeDir(entry.dir);
        emit(entry, { id, url, status: "failed", message: MESSAGES[result.kind], canUpdate: CAN_UPDATE.has(result.kind) });
        return;
      }
      const info = await stat(result.path);
      emit(entry, { id, url, status: "done", title: result.title || title || "", path: result.path, sizeBytes: info.size });
    } catch (error) {
      await removeDir(entry.dir);
      if (entry.abort.signal.aborted) emit(entry, { id, url, status: "cancelled" });
      else {
        deps.log.error("URL import failed", String(error));
        emit(entry, { id, url, status: "failed", message: MESSAGES.extractor, canUpdate: true });
      }
    }
  }

  async function start(url: string): Promise<Result<{ importId: string }>> {
    if (current && (current.state.status === "downloading" || current.state.status === "finishing")) return { ok: false, message: MESSAGES.busy };
    // R7: a new import replaces an unused one
    if (current) await removeDir(current.dir);
    const id = newId();
    const entry: Entry = {
      state: { id, url, status: "downloading", receivedBytes: 0 },
      dir: join(deps.stagingRoot(), id),
      confirmedAt: new Date(now()).toISOString(), // R1: the box was ticked to start this
      abort: new AbortController(),
    };
    current = entry;
    emit(entry, entry.state);
    void run(entry);
    return { ok: true, importId: id };
  }

  // a running import stops; a finished one is thrown away (the user picked another video)
  async function cancel(id: string): Promise<Result> {
    const entry = current;
    if (entry?.state.id !== id) return { ok: true };
    if (entry.state.status === "downloading" || entry.state.status === "finishing") entry.abort.abort();
    else if (entry.state.status === "done") {
      current = undefined;
      await removeDir(entry.dir);
      emit(entry, { id, url: entry.state.url, status: "cancelled" });
    }
    return { ok: true };
  }

  // the finished import a project is about to take, if it is still there
  function finished(id: string): FinishedImport | undefined {
    const state = current?.state;
    if (!current || state?.id !== id || state.status !== "done") return undefined;
    return { path: state.path, title: state.title, url: state.url, confirmedAt: current.confirmedAt };
  }

  // after project:create moved the file away
  async function release(id: string) {
    if (current?.state.id !== id) return;
    const { dir } = current;
    current = undefined;
    await removeDir(dir);
  }

  // R7: nothing staged survives a restart
  async function cleanup() {
    await removeDir(deps.stagingRoot());
  }

  async function updateDownloader(): Promise<Result<{ message: string }>> {
    const result = await deps.update();
    if (!result.ok) {
      deps.log.warn("yt-dlp update failed", result.detail);
      return { ok: false, message: MESSAGES.updateFailed };
    }
    return { ok: true, message: result.message || MESSAGES.updated };
  }

  return { start, cancel, current: () => current?.state ?? null, finished, release, cleanup, updateDownloader };
}

type ImportService = ReturnType<typeof createImportService>;

export { createImportService, MESSAGES };
export type { FinishedImport, ImportDeps, ImportService };
