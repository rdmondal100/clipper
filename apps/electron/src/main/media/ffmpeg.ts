import { runTool } from "./process";

type FfmpegOptions = {
  signal: AbortSignal; // cancel kills ffmpeg (SPEC-030 R8, SPEC-100 R7)
  durationSec: number; // of the output, to turn out_time into a fraction
  onProgress?: (fraction: number) => void;
};

type FfmpegResult = { ok: true } | { ok: false; exitCode: number | null; diskFull: boolean; stderr: string };

// quiet except for errors, machine-readable progress on stdout, never waits for keyboard input
const BASE_ARGS = ["-hide_banner", "-nostdin", "-v", "error", "-nostats", "-progress", "pipe:1", "-y"];

// SPEC-030 R4: `-progress pipe:1` prints key=value lines; out_time_us ÷ duration is the fraction
function createProgressReader(durationSec: number, onProgress: (fraction: number) => void) {
  return (line: string) => {
    if (line === "progress=end") {
      onProgress(1);
      return;
    }
    const match = /^out_time_us=(-?\d+)$/.exec(line);
    if (!match || !(durationSec > 0)) return;
    const seconds = Number(match[1]) / 1_000_000;
    onProgress(Math.min(1, Math.max(0, seconds / durationSec)));
  };
}

// POSIX wording, and the Windows one some builds print
function isDiskFull(stderr: string) {
  return /no space left on device|not enough space on the disk/i.test(stderr);
}

// runs ffmpeg with progress; resolves with a result, rejects only when it can't start or is aborted
async function runFfmpeg(bin: string, args: string[], options: FfmpegOptions): Promise<FfmpegResult> {
  const { signal, durationSec, onProgress } = options;
  const read = onProgress ? createProgressReader(durationSec, onProgress) : () => {};
  const result = await runTool(bin, [...BASE_ARGS, ...args], { signal, onStdoutLine: read });
  if (result.exitCode === 0) return { ok: true };
  return { ok: false, exitCode: result.exitCode, diskFull: isDiskFull(result.stderr), stderr: result.stderr };
}

export { createProgressReader, isDiskFull, runFfmpeg };
export type { FfmpegOptions, FfmpegResult };
