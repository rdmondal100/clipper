import { dirname, join } from "node:path";
import { runTool } from "./process";

// SPEC-190: yt-dlp for URL import. No Electron: main passes the binaries and folders.

type YtDlpBins = { ytDlp: string; ffmpeg: string };

type DownloadProgress = { receivedBytes: number; totalBytes?: number; fraction?: number };

type YtDlpErrorKind = "unsupported" | "login" | "unavailable" | "live" | "network" | "diskFull" | "missing" | "extractor";

type DownloadResult = { ok: true; path: string; title: string } | { ok: false; kind: YtDlpErrorKind; detail: string };

type DownloadOptions = {
  url: string;
  dir: string; // the staging folder; yt-dlp writes source.mp4 here
  signal?: AbortSignal;
  onProgress?: (progress: DownloadProgress) => void;
  onTitle?: (title: string) => void;
};

const PROGRESS_TAG = "[clipper-progress]";
const TITLE_TAG = "[clipper-title]";
const FILE_TAG = "[clipper-file]";
const POST_TAG = "[clipper-post]";
const SIZES_TAG = "[clipper-sizes]";

// R2: up to 1080p, H.264 + AAC first (every ffmpeg decodes it), always ending in an .mp4
function buildDownloadArgs(url: string, dir: string, ffmpegPath: string) {
  return [
    "--ignore-config", // R3: no user config, so no cookies or other output paths
    "--no-playlist",
    "--playlist-items", "1", // R6: a playlist or channel link gives its first video
    "--match-filter", "!is_live", // R6: a running stream would never finish
    "-f", "bv*+ba/b",
    "-S", "res:1080,vcodec:h264,acodec:aac",
    "--merge-output-format", "mp4",
    "--remux-video", "mp4",
    "--ffmpeg-location", dirname(ffmpegPath),
    "--no-mtime",
    "--no-part", // a cancelled run leaves files in the staging folder only, which is deleted anyway
    "--socket-timeout", "30",
    "--encoding", "utf-8",
    "--quiet", "--progress", "--newline", "--no-simulate",
    "--progress-template", `download:${PROGRESS_TAG} %(progress.downloaded_bytes)s %(progress.total_bytes,progress.total_bytes_estimate)s`,
    "--progress-template", `postprocess:${POST_TAG} %(progress.postprocessor)s`,
    "--print", `before_dl:${TITLE_TAG} %(title)s`,
    // progress lines only know the current file, so the overall size comes from the chosen formats
    "--print", `before_dl:${SIZES_TAG} %(requested_formats.0.filesize,requested_formats.0.filesize_approx)s %(requested_formats.1.filesize,requested_formats.1.filesize_approx)s %(filesize,filesize_approx)s`,
    "--print", `after_move:${FILE_TAG} %(filepath)s`,
    "-o", join(dir, "source.%(ext)s"),
    "--", // R8: the link can't be read as an option
    url,
  ];
}

function positiveNumber(text: string | undefined) {
  const value = Number(text);
  return text && text !== "NA" && Number.isFinite(value) && value > 0 ? value : undefined;
}

type LineEvent =
  | { kind: "progress"; downloaded: number; fileTotal?: number }
  | { kind: "sizes"; total?: number }
  | { kind: "title"; title: string }
  | { kind: "file"; path: string }
  | { kind: "post" };

// one stdout line → what it says; other lines are ignored
function parseLine(line: string): LineEvent | undefined {
  if (line.startsWith(TITLE_TAG)) return { kind: "title", title: line.slice(TITLE_TAG.length).trim() };
  if (line.startsWith(FILE_TAG)) return { kind: "file", path: line.slice(FILE_TAG.length).trim() };
  if (line.startsWith(POST_TAG)) return { kind: "post" };
  if (line.startsWith(SIZES_TAG)) {
    const [video, audio, single] = line.slice(SIZES_TAG.length).trim().split(/\s+/).map(positiveNumber);
    // video + audio when both are known; a single-file format has only its own size
    return { kind: "sizes", total: video && audio ? video + audio : video || audio ? undefined : single };
  }
  if (!line.startsWith(PROGRESS_TAG)) return undefined;
  const [downloaded, fileTotal] = line.slice(PROGRESS_TAG.length).trim().split(/\s+/);
  const bytes = Number(downloaded);
  if (!Number.isFinite(bytes)) return undefined;
  return { kind: "progress", downloaded: bytes, fileTotal: positiveNumber(fileTotal) };
}

// video and audio download one after the other; bytes restart at 0 for the second file
function createProgressTracker() {
  let overall: number | undefined;
  let done = 0; // bytes of the files already finished
  let last = 0;
  let lastFileTotal = 0;
  return {
    setTotal(total: number | undefined) {
      overall = total;
    },
    progress(event: Extract<LineEvent, { kind: "progress" }>): DownloadProgress {
      if (event.downloaded < last) done += lastFileTotal || last;
      last = event.downloaded;
      lastFileTotal = event.fileTotal ?? 0;
      const receivedBytes = done + event.downloaded;
      const known = overall ?? (done === 0 ? event.fileTotal : undefined);
      if (!known) return { receivedBytes };
      const totalBytes = Math.max(known, receivedBytes); // sizes are estimates; never below what arrived
      return { receivedBytes, totalBytes, fraction: Math.min(0.99, receivedBytes / totalBytes) }; // 1 only when the file exists
    },
  };
}

// R4 and the spec's error table: yt-dlp's "ERROR:" line → what the user is told
function classifyError(stderr: string): YtDlpErrorKind {
  const errors = stderr.split(/\r?\n/).filter((line) => line.startsWith("ERROR:"));
  const text = errors.length > 0 ? errors.join("\n") : stderr;
  if (/No space left on device|not enough space on the disk|Errno 28/i.test(text)) return "diskFull";
  if (/Private video|Sign in|log ?in|members-only|requires authentication|--cookies/i.test(text)) return "login";
  if (/live event will begin|Premieres in|currently live/i.test(text)) return "live";
  if (/Video unavailable|video is (not|no longer) available|has been removed|HTTP Error 404|HTTP Error 410/i.test(text)) return "unavailable";
  if (/Unsupported URL|is not a valid URL/i.test(text)) return "unsupported";
  if (/getaddrinfo|timed out|Connection (refused|reset|aborted)|Network is unreachable|Temporary failure in name resolution|Failed to resolve|No route to host/i.test(text)) return "network";
  return "extractor";
}

function lastLines(text: string, count: number) {
  return text.trim().split(/\r?\n/).slice(-count).join("\n");
}

// R2: download one video into dir; rejects only on abort
async function downloadVideo(bins: YtDlpBins, options: DownloadOptions): Promise<DownloadResult> {
  const track = createProgressTracker();
  let title = "";
  let path = "";
  let result;
  try {
    result = await runTool(bins.ytDlp, buildDownloadArgs(options.url, options.dir, bins.ffmpeg), {
      signal: options.signal,
      killTree: true,
      env: { PYTHONIOENCODING: "utf-8", PYTHONUTF8: "1" }, // bn/hi titles survive the Windows console code page
      onStdoutLine: (line) => {
        const event = parseLine(line);
        if (!event) return;
        if (event.kind === "progress") options.onProgress?.(track.progress(event));
        else if (event.kind === "sizes") track.setTotal(event.total);
        else if (event.kind === "title") {
          title = event.title;
          options.onTitle?.(title);
        } else if (event.kind === "file") path = event.path;
      },
    });
  } catch (error) {
    if (options.signal?.aborted) throw error;
    return { ok: false, kind: "missing", detail: error instanceof Error ? error.message : String(error) };
  }
  if (result.exitCode !== 0) return { ok: false, kind: classifyError(result.stderr), detail: lastLines(result.stderr, 3) };
  // exit 0 without a file: the live-stream filter (R6) skipped it
  if (!path) return { ok: false, kind: "live", detail: "no file was written" };
  return { ok: true, path, title };
}

// the line naming the version yt-dlp ended on, e.g. "Updated yt-dlp to: stable@2026.12.01"
function updateMessage(output: string) {
  const line = output.split(/\r?\n/).filter((text) => /up to date|Updated yt-dlp/i.test(text)).pop();
  return line?.trim() ?? lastLines(output, 1);
}

// R4: yt-dlp replaces its own exe
async function updateYtDlp(bin: string, signal?: AbortSignal): Promise<{ ok: true; message: string } | { ok: false; detail: string }> {
  let result;
  try {
    result = await runTool(bin, ["--ignore-config", "-U"], { signal, killTree: true });
  } catch (error) {
    if (signal?.aborted) throw error;
    return { ok: false, detail: error instanceof Error ? error.message : String(error) };
  }
  const output = `${result.stdout}\n${result.stderr}`;
  if (result.exitCode !== 0) return { ok: false, detail: lastLines(output, 3) };
  return { ok: true, message: updateMessage(output) };
}

export { buildDownloadArgs, classifyError, createProgressTracker, downloadVideo, parseLine, updateMessage, updateYtDlp };
export type { DownloadOptions, DownloadProgress, DownloadResult, YtDlpBins, YtDlpErrorKind };
