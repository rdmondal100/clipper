// SPEC-170 (M0): are the command-line tools, caption fonts and presets where the app expects them?
// Pure checks; scripts/check-bins.ts passes in the disk and spawn, tests pass fakes.
import { join } from "node:path";
import { LANGUAGE_CODES, LANGUAGES } from "@shared/languages";

type ToolRun = { error?: Error; status: number | null; stdout: string; stderr: string };

type CheckDeps = {
  binDir: string;
  fontsDir: string;
  presetsPath: string;
  exe: string; // ".exe" on Windows
  exists: (path: string) => boolean;
  run: (file: string, args: string[]) => ToolRun;
};

type CheckItem = { ok: boolean; label: string; detail: string };

type CheckReport = {
  binDir: string;
  fontsDir: string;
  binaries: CheckItem[];
  ffmpeg: CheckItem[]; // libass + encoders; empty when ffmpeg itself failed
  fonts: CheckItem[];
  other: CheckItem[];
  missing: number;
  exitCode: 0 | 2;
};

type Tool = { name: string; args: string[]; version: RegExp; hint: string };

// R4: where to get each one
const TOOLS: Tool[] = [
  {
    name: "ffmpeg",
    args: ["-hide_banner", "-version"],
    version: /^ffmpeg version (\S+)/m,
    hint: "A Windows build with libass, e.g. a 'full' build from gyan.dev or BtbN (licence: ADR-0006).",
  },
  {
    name: "ffprobe",
    args: ["-hide_banner", "-version"],
    version: /^ffprobe version (\S+)/m,
    hint: "Comes in the same download as ffmpeg.",
  },
  {
    name: "whisper-cli",
    args: ["--version"],
    version: /^whisper\.cpp version: (\S+)/m,
    hint: "Windows release of whisper.cpp (official GitHub repo): copy whisper-cli.exe and its DLLs.",
  },
  {
    name: "yt-dlp",
    args: ["--version"],
    version: /^(\d{4}\.\d{1,2}\.\d{1,2}\S*)/m,
    hint: "yt-dlp.exe from the yt-dlp GitHub releases (only needed for SPEC-190).",
  },
];

// the encoders SPEC-100 R1 tries, in its order: hardware first, then the ADR-0006 software fallback
const H264_ENCODERS = ["h264_nvenc", "h264_qsv", "h264_amf", "libx264", "libopenh264"];

// Windows reports a missing DLL as this exit code, with no output at all
const DLL_NOT_FOUND = 0xc0000135;

function exitCodeText(status: number) {
  return status > 0xffff ? `0x${status.toString(16).toUpperCase()}` : String(status);
}

function checkTool(tool: Tool, deps: CheckDeps): CheckItem {
  const path = join(deps.binDir, `${tool.name}${deps.exe}`);
  const fail = (detail: string): CheckItem => ({ ok: false, label: tool.name, detail });
  if (!deps.exists(path)) return fail(`missing — ${tool.hint}`);

  const run = deps.run(path, tool.args);
  if (run.error) return fail(`won't start: ${run.error.message} — ${tool.hint}`);
  if (run.status === DLL_NOT_FOUND) return fail(`won't start (exit code ${exitCodeText(run.status)}): a DLL is missing next to it — ${tool.hint}`);
  if (run.status !== 0) return fail(`failed (exit code ${run.status === null ? "none" : exitCodeText(run.status)}) — ${tool.hint}`);

  // some builds exit 0 on flags they don't know, so the version line is the real proof it works
  const version = tool.version.exec(`${run.stdout}\n${run.stderr}`)?.[1];
  if (version === undefined) return fail(`runs but printed no version, probably too old — ${tool.hint}`);
  return { ok: true, label: tool.name, detail: version };
}

// `ffmpeg -encoders` lines look like " V....D libx264   description"; the name is the second word
function listedEncoders(output: string) {
  const names = new Set(
    output
      .split(/\r?\n/)
      .map((line) => line.trim().split(/\s+/))
      .filter((words) => /^[VAS][.A-Z]{5}$/.test(words[0] ?? ""))
      .map((words) => words[1]),
  );
  return H264_ENCODERS.filter((name) => names.has(name));
}

// R2: captions need libass (the subtitles filter); render needs an H.264 encoder SPEC-100 can pick
function checkFfmpeg(deps: CheckDeps): CheckItem[] {
  const ffmpeg = join(deps.binDir, `ffmpeg${deps.exe}`);

  const filters = deps.run(ffmpeg, ["-hide_banner", "-filters"]).stdout;
  const hasLibass = /^\s*\S*\s+subtitles\s/m.test(filters);
  const libass: CheckItem = {
    ok: hasLibass,
    label: "ffmpeg libass (subtitles filter)",
    detail: hasLibass ? "present" : "missing — pick a build that includes libass",
  };

  const found = listedEncoders(deps.run(ffmpeg, ["-hide_banner", "-encoders"]).stdout);
  const encoders: CheckItem = {
    ok: found.length > 0,
    label: "H.264 encoders listed",
    detail: found.length > 0 ? found.join(", ") : `none of ${H264_ENCODERS.join(", ")}`,
  };
  return [libass, encoders];
}

// R3: font names come from the language registry, the one place that knows them (SPEC-001)
function checkFonts(deps: CheckDeps): CheckItem[] {
  return LANGUAGE_CODES.map((code) => {
    const file = LANGUAGES[code].captionFont.file;
    const ok = deps.exists(join(deps.fontsDir, file));
    return { ok, label: file, detail: ok ? code : `missing (${code}) — static TTF from Google Fonts (SIL OFL), see SPEC-170` };
  });
}

function checkBins(deps: CheckDeps): CheckReport {
  const binaries = TOOLS.map((tool) => checkTool(tool, deps));
  const ffmpegWorks = binaries.find((entry) => entry.label === "ffmpeg")?.ok === true;
  const ffmpeg = ffmpegWorks ? checkFfmpeg(deps) : [];
  const fonts = checkFonts(deps);
  const presetsOk = deps.exists(deps.presetsPath);
  const other: CheckItem[] = [{ ok: presetsOk, label: "resources/presets.json", detail: presetsOk ? "" : "missing — see SPEC-100" }];

  // R4: exit 0 only when nothing is missing or broken
  const missing = [...binaries, ...ffmpeg, ...fonts, ...other].filter((entry) => !entry.ok).length;
  return { binDir: deps.binDir, fontsDir: deps.fontsDir, binaries, ffmpeg, fonts, other, missing, exitCode: missing === 0 ? 0 : 2 };
}

function formatItem(entry: CheckItem) {
  return `${entry.ok ? "✔" : "✘"} ${entry.label}${entry.detail ? `  ${entry.detail}` : ""}`;
}

function formatReport(report: CheckReport) {
  return [
    `Binaries in ${report.binDir}`,
    "",
    ...[...report.binaries, ...report.ffmpeg].map(formatItem),
    "",
    `Fonts in ${report.fontsDir}`,
    "",
    ...[...report.fonts, ...report.other].map(formatItem),
    "",
    report.missing === 0 ? "All set." : `${report.missing} item(s) missing. See docs/specs/170-binaries-packaging.md`,
  ];
}

export { checkBins, formatReport };
export type { CheckDeps, CheckItem, CheckReport, ToolRun };
