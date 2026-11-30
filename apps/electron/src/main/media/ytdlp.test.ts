import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildDownloadArgs, classifyError, createProgressTracker, parseLine, updateMessage } from "./ytdlp";
import type { YtDlpErrorKind } from "./ytdlp";

describe("buildDownloadArgs", () => {
  it("matches the snapshot: up to 1080p, mp4, no config, no playlist, no live, link after --", () => {
    const args = buildDownloadArgs("https://www.youtube.com/watch?v=abc", join("C:", "P", ".imports", "x"), join("C:", "bin", "ffmpeg.exe"));
    expect(args.map((arg) => arg.replaceAll("\\", "/"))).toMatchInlineSnapshot(`
      [
        "--ignore-config",
        "--no-playlist",
        "--playlist-items",
        "1",
        "--match-filter",
        "!is_live",
        "-f",
        "bv*+ba/b",
        "-S",
        "res:1080,vcodec:h264,acodec:aac",
        "--merge-output-format",
        "mp4",
        "--remux-video",
        "mp4",
        "--ffmpeg-location",
        "C:/bin",
        "--no-mtime",
        "--no-part",
        "--socket-timeout",
        "30",
        "--encoding",
        "utf-8",
        "--quiet",
        "--progress",
        "--newline",
        "--no-simulate",
        "--progress-template",
        "download:[clipper-progress] %(progress.downloaded_bytes)s %(progress.total_bytes,progress.total_bytes_estimate)s",
        "--progress-template",
        "postprocess:[clipper-post] %(progress.postprocessor)s",
        "--print",
        "before_dl:[clipper-title] %(title)s",
        "--print",
        "before_dl:[clipper-sizes] %(requested_formats.0.filesize,requested_formats.0.filesize_approx)s %(requested_formats.1.filesize,requested_formats.1.filesize_approx)s %(filesize,filesize_approx)s",
        "--print",
        "after_move:[clipper-file] %(filepath)s",
        "-o",
        "C:/P/.imports/x/source.%(ext)s",
        "--",
        "https://www.youtube.com/watch?v=abc",
      ]
    `);
  });

  it("keeps a link that looks like an option after -- (R8)", () => {
    const args = buildDownloadArgs("--exec=calc", "dir", "ffmpeg.exe");
    expect(args.slice(-2)).toEqual(["--", "--exec=calc"]);
  });
});

describe("parseLine", () => {
  it("reads title and file lines, keeping bn/hi text", () => {
    expect(parseLine("[clipper-title] আমার প্রথম ভিডিও — हिन्दी")).toEqual({ kind: "title", title: "আমার প্রথম ভিডিও — हिन्दी" });
    expect(parseLine("[clipper-file] C:\\P\\.imports\\x\\source.mp4")).toEqual({ kind: "file", path: "C:\\P\\.imports\\x\\source.mp4" });
    expect(parseLine("[clipper-post] Merger")).toEqual({ kind: "post" });
  });

  it("reads progress, with NA for unknown sizes", () => {
    expect(parseLine("[clipper-progress] 1024 4096")).toEqual({ kind: "progress", downloaded: 1024, fileTotal: 4096 });
    expect(parseLine("[clipper-progress] 1024 NA")).toEqual({ kind: "progress", downloaded: 1024, fileTotal: undefined });
  });

  it("adds video and audio sizes, or takes a single file's size", () => {
    expect(parseLine("[clipper-sizes] 433081 309288 NA")).toEqual({ kind: "sizes", total: 742369 });
    expect(parseLine("[clipper-sizes] NA NA 5000")).toEqual({ kind: "sizes", total: 5000 });
    expect(parseLine("[clipper-sizes] 433081 NA NA")).toEqual({ kind: "sizes", total: undefined });
  });

  it("ignores other lines", () => {
    expect(parseLine("[youtube] abc: Downloading webpage")).toBeUndefined();
    expect(parseLine("[clipper-progress] NA NA NA")).toBeUndefined();
  });
});

describe("createProgressTracker", () => {
  // the shape of a real run (19 s YouTube video: 433,081 B video, then 309,288 B audio)
  it("adds the audio file's bytes to the finished video's", () => {
    const track = createProgressTracker();
    track.setTotal(742369);
    expect(track.progress({ kind: "progress", downloaded: 261120, fileTotal: 433081 })).toMatchObject({ receivedBytes: 261120, totalBytes: 742369 });
    expect(track.progress({ kind: "progress", downloaded: 433081, fileTotal: 433081 }).fraction).toBeCloseTo(0.583, 3);
    expect(track.progress({ kind: "progress", downloaded: 1024, fileTotal: 309288 })).toMatchObject({ receivedBytes: 434105 });
    // never 1 before the file exists
    expect(track.progress({ kind: "progress", downloaded: 309288, fileTotal: 309288 })).toMatchObject({ receivedBytes: 742369, fraction: 0.99 });
  });

  it("uses the file's own total without a known overall size, and none when nothing is known", () => {
    expect(createProgressTracker().progress({ kind: "progress", downloaded: 50, fileTotal: 200 })).toEqual({ receivedBytes: 50, totalBytes: 200, fraction: 0.25 });
    expect(createProgressTracker().progress({ kind: "progress", downloaded: 50 })).toEqual({ receivedBytes: 50 });
  });

  it("never reports a total below the bytes received (sizes are estimates)", () => {
    const track = createProgressTracker();
    track.setTotal(100);
    expect(track.progress({ kind: "progress", downloaded: 150 })).toEqual({ receivedBytes: 150, totalBytes: 150, fraction: 0.99 });
  });
});

// real yt-dlp error lines (2026.11 builds), one per row of the spec's error table
const ERRORS: [string, YtDlpErrorKind][] = [
  ["ERROR: [generic] Unsupported URL: https://example.com/page", "unsupported"],
  ["ERROR: [youtube] abc: Private video. Sign in if you've been granted access to this video", "login"],
  ["ERROR: [youtube] abc: Join this channel to get access to members-only content like this video, and other exclusive perks.", "login"],
  ["ERROR: [youtube] abc: Sign in to confirm you're not a bot. Use --cookies-from-browser or --cookies for the authentication.", "login"],
  ["ERROR: [youtube] abc: Video unavailable. This video has been removed by the uploader", "unavailable"],
  ["ERROR: [vimeo] 123: Unable to download webpage: HTTP Error 404: Not Found (caused by <HTTPError 404: Not Found>)", "unavailable"],
  ["ERROR: [youtube] abc: This live event will begin in 3 hours.", "live"],
  ["ERROR: [youtube] abc: Unable to download API page: <urlopen error [Errno 11001] getaddrinfo failed> (caused by TransportError('<urlopen error [Errno 11001] getaddrinfo failed>'))", "network"],
  ["ERROR: [facebook] 1: Unable to download webpage: The read operation timed out (caused by TransportError('The read operation timed out'))", "network"],
  ["ERROR: unable to write data: [Errno 28] No space left on device", "diskFull"],
  ["ERROR: [youtube] abc: Unable to extract initial player response; please report this issue on  https://github.com/yt-dlp/yt-dlp/issues?q= , filling out the appropriate issue template. Confirm you are on the latest version using  yt-dlp -U", "extractor"],
  ["ERROR: unable to download video data: HTTP Error 403: Forbidden", "extractor"],
  ["ERROR: [youtube] abc: Requested format is not available. Use --list-formats for a list of available formats", "extractor"],
];

describe("classifyError", () => {
  it.each(ERRORS)("%s → %s", (line, kind) => {
    expect(classifyError(`WARNING: [youtube] something minor\n${line}\n`)).toBe(kind);
  });
});

describe("updateMessage (R4)", () => {
  it("picks the line naming the version yt-dlp ended on", () => {
    const updated = "Current version: stable@2026.11.23 from yt-dlp/yt-dlp\nLatest version: stable@2026.12.01 from yt-dlp/yt-dlp\nCurrent Build Hash: abc\nUpdating to stable@2026.12.01 from yt-dlp/yt-dlp ...\nUpdated yt-dlp to stable@2026.12.01 from yt-dlp/yt-dlp\n";
    expect(updateMessage(updated)).toBe("Updated yt-dlp to stable@2026.12.01 from yt-dlp/yt-dlp");
    expect(updateMessage("Latest version: stable@2026.11.23 from yt-dlp/yt-dlp\nyt-dlp is up to date (stable@2026.11.23 from yt-dlp/yt-dlp)\n")).toBe("yt-dlp is up to date (stable@2026.11.23 from yt-dlp/yt-dlp)");
  });
});
