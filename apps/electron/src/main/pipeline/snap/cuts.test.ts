import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { runTool } from "../../media";
import { createSceneDetector, parseCutTimes } from "../../media/scenes";
import { applySceneCuts, cutWindows } from "./cuts";

const BOUNDS = { firstWordStart: 10.15, lastWordEnd: 39.7, minSec: 20 };

describe("applySceneCuts (R6, R6b, R6c)", () => {
  it("moves the start to a cut 0.2 s inside it", () => {
    expect(applySceneCuts({ start: 10, end: 40 }, [10.2], { ...BOUNDS, firstWordStart: 10.3 })).toEqual({ start: 10.2, end: 40 });
  });

  it("moves the end back to a cut 0.2 s inside it", () => {
    expect(applySceneCuts({ start: 10, end: 40 }, [39.8], BOUNDS)).toEqual({ start: 10, end: 39.8 });
  });

  it("never moves an edge into a word", () => {
    // the first word starts at 10.15, the cut is at 10.2: moving would clip the word
    expect(applySceneCuts({ start: 10, end: 40 }, [10.2], BOUNDS)).toEqual({ start: 10, end: 40 });
    expect(applySceneCuts({ start: 10, end: 40 }, [39.65], BOUNDS)).toEqual({ start: 10, end: 40 });
  });

  it("ignores cuts outside the clip or more than 0.3 s inside, and takes the last of several", () => {
    expect(applySceneCuts({ start: 10, end: 40 }, [9.9, 10.5, 40.1], { ...BOUNDS, firstWordStart: 11 })).toEqual({ start: 10, end: 40 });
    expect(applySceneCuts({ start: 10, end: 40 }, [10.1, 10.25], { ...BOUNDS, firstWordStart: 11 })).toEqual({ start: 10.25, end: 40 });
  });

  it("skips a move that would make the clip shorter than minSec", () => {
    expect(applySceneCuts({ start: 10, end: 30.1 }, [10.2], { firstWordStart: 10.3, lastWordEnd: 29, minSec: 20 })).toEqual({ start: 10, end: 30.1 });
  });

  it("scans ±3 s around each edge, inside the video", () => {
    expect(cutWindows({ start: 1, end: 40 }, 41.5)).toEqual([{ start: 0, end: 4 }, { start: 37, end: 41.5 }]);
  });
});

describe("parseCutTimes", () => {
  it("reads showinfo's pts_time and adds the window start", () => {
    const lines = [
      "[Parsed_showinfo_1 @ 000001] n:   0 pts:  59520 pts_time:4.96    duration: 512 fmt:yuv420p",
      "frame=  1 fps=0.0 q=-0.0 size=N/A time=00:00:04.96",
      "[Parsed_showinfo_1 @ 000001] n:   1 pts: 123 pts_time:7.5 duration: 512",
    ];
    expect(parseCutTimes(lines, 20)).toEqual([24.96, 27.5]);
  });
});

const APP_DIR = join(import.meta.dirname, "..", "..", "..", "..");
const EXE = process.platform === "win32" ? ".exe" : "";
const BIN_DIR = process.env.CLIPPER_BIN_DIR ? resolve(process.env.CLIPPER_BIN_DIR) : join(APP_DIR, "resources", "bin", "win-x64");
const FFMPEG = join(BIN_DIR, `ffmpeg${EXE}`);

describe.skipIf(!existsSync(FFMPEG))("createSceneDetector (real ffmpeg)", () => {
  it("finds a hard cut within one frame and nothing in a steady shot", async () => {
    const dir = await mkdtemp(join(tmpdir(), "clipper-scenes-"));
    try {
      const video = join(dir, "cut.mp4");
      // 4 s of one picture, then a hard cut to a different one at exactly 4.0 s (30 fps)
      const made = await runTool(FFMPEG, [
        "-hide_banner", "-v", "error", "-y",
        "-f", "lavfi", "-i", "testsrc2=s=854x480:r=30:d=4",
        "-f", "lavfi", "-i", "mandelbrot=s=854x480:r=30",
        "-filter_complex", "[1:v]trim=duration=4,setpts=PTS-STARTPTS[b];[0:v][b]concat=n=2:v=1[v]",
        "-map", "[v]", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", video,
      ]);
      expect(made.exitCode, made.stderr).toBe(0);
      const detect = createSceneDetector(FFMPEG);
      const cuts = await detect({ video, start: 1, end: 7, signal: new AbortController().signal });
      expect(cuts).toHaveLength(1);
      expect(Math.abs((cuts[0] ?? 0) - 4)).toBeLessThanOrEqual(1 / 30 + 0.001);
      expect(await detect({ video, start: 0, end: 3.5, signal: new AbortController().signal })).toEqual([]);
      expect(await detect({ video: join(dir, "missing.mp4"), start: 0, end: 1, signal: new AbortController().signal })).toEqual([]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
