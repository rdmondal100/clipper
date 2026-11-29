import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FRAME_MESSAGES, frameArgs, grabFrame } from "./frame";
import { runTool } from "./process";

const APP_DIR = join(import.meta.dirname, "..", "..", "..");
const EXE = process.platform === "win32" ? ".exe" : "";
const BIN_DIR = process.env.CLIPPER_BIN_DIR ? resolve(process.env.CLIPPER_BIN_DIR) : join(APP_DIR, "resources", "bin", "win-x64");
const bins = { ffmpeg: join(BIN_DIR, `ffmpeg${EXE}`), ffprobe: join(BIN_DIR, `ffprobe${EXE}`) };
const HAVE_BINS = existsSync(bins.ffmpeg) && existsSync(bins.ffprobe);

let root: string;
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "clipper-frame-"));
});
afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("media:frame (SPEC-085 R12)", () => {
  it("seeks, takes one frame and scales it to 960 wide", () => {
    expect(frameArgs("in.mp4", 12.5, "out.jpg")).toEqual(["-hide_banner", "-loglevel", "error", "-ss", "12.500", "-i", "in.mp4", "-frames:v", "1", "-vf", "scale=960:-2", "-q:v", "4", "-y", "out.jpg"]);
  });

  it("refuses a missing file", async () => {
    expect(await grabFrame(bins, join(root, "missing.mp4"), 0.2, root)).toEqual({ ok: false, message: FRAME_MESSAGES.unreadable });
  });

  it.skipIf(!HAVE_BINS)("returns a JPEG data URL and the source size", async () => {
    const video = join(root, "v.mp4");
    const args = ["-f", "lavfi", "-i", "testsrc2=s=1280x720:d=2", "-f", "lavfi", "-i", "sine=d=2", "-shortest", "-pix_fmt", "yuv420p", video];
    expect((await runTool(bins.ffmpeg, ["-hide_banner", "-loglevel", "error", ...args])).exitCode).toBe(0);
    const frame = await grabFrame(bins, video, 0.5, root);
    expect(frame).toMatchObject({ ok: true, width: 1280, height: 720 });
    expect(frame.ok && frame.dataUrl.startsWith("data:image/jpeg;base64,/9j/")).toBe(true);
  }, 60_000);
});
