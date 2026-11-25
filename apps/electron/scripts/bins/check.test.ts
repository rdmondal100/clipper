import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { LANGUAGE_CODES, LANGUAGES } from "@shared/languages";
import { checkBins, formatReport } from "./check";
import type { CheckDeps, CheckItem, ToolRun } from "./check";

const binDir = join("root", "bin");
const fontsDir = join("root", "fonts");
const presetsPath = join("root", "presets.json");

const TOOL_FILES = ["ffmpeg.exe", "ffprobe.exe", "whisper-cli.exe", "yt-dlp.exe"];
const FONT_FILES = LANGUAGE_CODES.map((code) => LANGUAGES[code].captionFont.file);

// trimmed real output of the builds recorded in SPEC-170's implementation notes
const FILTERS = [
  "Filters:",
  " .. ass               V->V       Render ASS subtitles onto input video using the libass library.",
  " .. subtitles         V->V       Render text subtitles onto input video using the libass library.",
  " .. scale             V->V       Scale the input video size and/or convert the image format.",
].join("\n");

const ENCODERS = [
  "Encoders:",
  " V..... = Video",
  " ------",
  " V....D libx264              libx264 H.264 / AVC / MPEG-4 AVC / MPEG-4 part 10 (codec h264)",
  " V....D libx264rgb           libx264 H.264 / AVC / MPEG-4 AVC / MPEG-4 part 10 RGB (codec h264)",
  " V....D h264_amf             AMD AMF H.264 Encoder (codec h264)",
  " V....D h264_mf              H264 via MediaFoundation (codec h264)",
  " V....D h264_nvenc           NVIDIA NVENC H.264 encoder (codec h264)",
  " V..... h264_qsv             H.264 / AVC / MPEG-4 AVC / MPEG-4 part 10 (Intel Quick Sync Video acceleration) (codec h264)",
  " V....D libx265              libx265 H.265 / HEVC (codec hevc)",
].join("\n");

const ok = (stdout: string): ToolRun => ({ status: 0, stdout, stderr: "" });

const WORKING: Record<string, ToolRun> = {
  "ffmpeg.exe -hide_banner -version": ok("ffmpeg version 9.1-full_build-www.gyan.dev Copyright (c) 2000-2026 the FFmpeg developers\nbuilt with gcc 15.2.0\n"),
  "ffprobe.exe -hide_banner -version": ok("ffprobe version 9.1-full_build-www.gyan.dev Copyright (c) 2007-2026 the FFmpeg developers\n"),
  "whisper-cli.exe --version": ok("whisper.cpp version: 1.9.5\n"),
  "yt-dlp.exe --version": ok("2026.11.23\n"),
  "ffmpeg.exe -hide_banner -filters": ok(FILTERS),
  "ffmpeg.exe -hide_banner -encoders": ok(ENCODERS),
};

// a fake disk and fake binaries; tests remove files or replace one command's output
function world(options: { missing?: string[]; runs?: Record<string, ToolRun> } = {}) {
  const all = [...TOOL_FILES.map((file) => join(binDir, file)), ...FONT_FILES.map((file) => join(fontsDir, file)), presetsPath];
  const missing = new Set(options.missing ?? []);
  const files = new Set(all.filter((path) => !missing.has(path)));
  const runs = { ...WORKING, ...options.runs };
  const run = vi.fn((file: string, args: string[]): ToolRun => {
    const key = `${file.slice(binDir.length + 1)} ${args.join(" ")}`;
    return runs[key] ?? { status: 1, stdout: "", stderr: `no fake output for ${key}` };
  });
  const deps: CheckDeps = { binDir, fontsDir, presetsPath, exe: ".exe", exists: (path) => files.has(path), run };
  return { deps, run };
}

const nothing = () => [...TOOL_FILES.map((file) => join(binDir, file)), ...FONT_FILES.map((file) => join(fontsDir, file))];
const item = (items: CheckItem[], label: string) => items.find((entry) => entry.label === label);

describe("checkBins with nothing in resources/bin (acceptance 1)", () => {
  it("exits 2 and lists all four binaries as missing, each with where to get it", () => {
    const { deps, run } = world({ missing: nothing() });
    const report = checkBins(deps);

    expect(report.exitCode).toBe(2);
    expect(report.binaries.map((entry) => [entry.label, entry.ok])).toEqual([
      ["ffmpeg", false],
      ["ffprobe", false],
      ["whisper-cli", false],
      ["yt-dlp", false],
    ]);
    expect(item(report.binaries, "ffmpeg")?.detail).toMatch(/libass.*gyan\.dev.*BtbN/);
    expect(item(report.binaries, "ffprobe")?.detail).toMatch(/same download as ffmpeg/);
    expect(item(report.binaries, "whisper-cli")?.detail).toMatch(/whisper\.cpp.*DLLs/);
    expect(item(report.binaries, "yt-dlp")?.detail).toMatch(/yt-dlp GitHub releases/);
    expect(run).not.toHaveBeenCalled();
  });

  it("prints every missing item with a cross and the hint, then the count", () => {
    const { deps } = world({ missing: nothing() });
    const text = formatReport(checkBins(deps)).join("\n");

    for (const name of ["ffmpeg", "ffprobe", "whisper-cli", "yt-dlp", ...FONT_FILES]) {
      expect(text).toMatch(new RegExp(`✘ ${name.replace(".", "\\.")}  missing`));
    }
    expect(text).toContain("7 item(s) missing. See docs/specs/170-binaries-packaging.md");
  });
});

describe("checkBins with everything present (acceptance 2)", () => {
  it("exits 0", () => {
    const report = checkBins(world().deps);
    expect(report.exitCode).toBe(0);
    expect(report.missing).toBe(0);
  });

  it("prints each binary's version (R1)", () => {
    const report = checkBins(world().deps);
    expect(report.binaries.map((entry) => [entry.label, entry.detail])).toEqual([
      ["ffmpeg", "9.1-full_build-www.gyan.dev"],
      ["ffprobe", "9.1-full_build-www.gyan.dev"],
      ["whisper-cli", "1.9.5"],
      ["yt-dlp", "2026.11.23"],
    ]);
  });

  it("reports libass and lists the H.264 encoders SPEC-100 can use, in its order (R2)", () => {
    const report = checkBins(world().deps);
    expect(item(report.ffmpeg, "ffmpeg libass (subtitles filter)")).toMatchObject({ ok: true, detail: "present" });
    // libx264rgb and h264_mf are listed by ffmpeg but are not encoders SPEC-100 picks from
    expect(item(report.ffmpeg, "H.264 encoders listed")).toMatchObject({ ok: true, detail: "h264_nvenc, h264_qsv, h264_amf, libx264" });
  });

  it("prints ticks, the folders and 'All set.'", () => {
    const lines = formatReport(checkBins(world().deps));
    expect(lines).toContain(`Binaries in ${binDir}`);
    expect(lines).toContain(`Fonts in ${fontsDir}`);
    expect(lines).toContain("✔ whisper-cli  1.9.5");
    expect(lines).toContain("✔ ffmpeg libass (subtitles filter)  present");
    expect(lines.at(-1)).toBe("All set.");
    expect(lines.join("\n")).not.toContain("✘");
  });
});

describe("checkBins with a binary that is present but broken (R1)", () => {
  it("counts a binary that won't start", () => {
    const report = checkBins(world({ runs: { "yt-dlp.exe --version": { error: new Error("spawn EACCES"), status: null, stdout: "", stderr: "" } } }).deps);
    expect(item(report.binaries, "yt-dlp")).toMatchObject({ ok: false, detail: expect.stringContaining("won't start: spawn EACCES") });
    expect(report.exitCode).toBe(2);
  });

  it("names a missing DLL when Windows refuses to load the binary", () => {
    // 0xC0000135: whisper-cli.exe copied without whisper.dll / ggml*.dll; no output at all
    const report = checkBins(world({ runs: { "whisper-cli.exe --version": { status: 0xc0000135, stdout: "", stderr: "" } } }).deps);
    expect(item(report.binaries, "whisper-cli")).toMatchObject({ ok: false, detail: expect.stringMatching(/0xC0000135.*DLL/) });
    expect(report.exitCode).toBe(2);
  });

  it("counts a non-zero exit", () => {
    const report = checkBins(world({ runs: { "ffprobe.exe -hide_banner -version": { status: 1, stdout: "", stderr: "boom" } } }).deps);
    expect(item(report.binaries, "ffprobe")).toMatchObject({ ok: false, detail: expect.stringContaining("exit code 1") });
  });

  it("counts a binary that runs but reports no version (old whisper-cli without --version exits 0)", () => {
    const report = checkBins(world({ runs: { "whisper-cli.exe --version": ok("error: unknown argument: --version\n\nusage: whisper-cli [options] file0 ...") } }).deps);
    expect(item(report.binaries, "whisper-cli")).toMatchObject({ ok: false, detail: expect.stringContaining("no version") });
    expect(report.exitCode).toBe(2);
  });

  it("skips the libass and encoder checks when ffmpeg itself is missing or broken", () => {
    const missing = world({ missing: [join(binDir, "ffmpeg.exe")] });
    expect(checkBins(missing.deps).ffmpeg).toEqual([]);
    expect(missing.run).not.toHaveBeenCalledWith(join(binDir, "ffmpeg.exe"), expect.anything());

    const broken = checkBins(world({ runs: { "ffmpeg.exe -hide_banner -version": { status: 0xc0000135, stdout: "", stderr: "" } } }).deps);
    expect(broken.ffmpeg).toEqual([]);
  });
});

describe("checkBins ffmpeg features (R2)", () => {
  it("fails when ffmpeg has no subtitles filter (no libass)", () => {
    const report = checkBins(world({ runs: { "ffmpeg.exe -hide_banner -filters": ok(" .. scale  V->V  Scale the input video size.") } }).deps);
    expect(item(report.ffmpeg, "ffmpeg libass (subtitles filter)")).toMatchObject({ ok: false, detail: expect.stringContaining("libass") });
    expect(report.exitCode).toBe(2);
  });

  it("fails when no usable H.264 encoder is listed", () => {
    const report = checkBins(world({ runs: { "ffmpeg.exe -hide_banner -encoders": ok(" V....D libx265  libx265 H.265 / HEVC (codec hevc)\n V....D h264_mf  H264 via MediaFoundation") } }).deps);
    expect(item(report.ffmpeg, "H.264 encoders listed")).toMatchObject({ ok: false, detail: expect.stringContaining("none") });
    expect(report.exitCode).toBe(2);
  });

  it("accepts an LGPL build whose only software encoder is libopenh264 (ADR-0006 option 2)", () => {
    const report = checkBins(world({ runs: { "ffmpeg.exe -hide_banner -encoders": ok(" V....D libopenh264  OpenH264 H.264 / AVC (codec h264)") } }).deps);
    expect(item(report.ffmpeg, "H.264 encoders listed")).toMatchObject({ ok: true, detail: "libopenh264" });
  });
});

describe("checkBins fonts and presets (R3)", () => {
  it("checks the caption font of every language in the registry: bn, en and hi", () => {
    const report = checkBins(world().deps);
    expect(report.fonts.map((entry) => [entry.label, entry.detail])).toEqual(
      LANGUAGE_CODES.map((code) => [LANGUAGES[code].captionFont.file, code]),
    );
  });

  it("fails when one font is missing and says where to get it", () => {
    const hindi = LANGUAGES.hi.captionFont.file;
    const report = checkBins(world({ missing: [join(fontsDir, hindi)] }).deps);
    expect(report.fonts.filter((entry) => !entry.ok).map((entry) => entry.label)).toEqual([hindi]);
    expect(item(report.fonts, hindi)?.detail).toMatch(/^missing \(hi\) — static TTF from Google Fonts \(SIL OFL\)/);
    expect(report.exitCode).toBe(2);
  });

  it("fails when presets.json is missing", () => {
    const report = checkBins(world({ missing: [presetsPath] }).deps);
    expect(report.other).toEqual([{ ok: false, label: "resources/presets.json", detail: "missing — see SPEC-100" }]);
    expect(report.exitCode).toBe(2);
  });
});
