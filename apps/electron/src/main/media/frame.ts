// SPEC-085 R12: one still frame of the source, so the user can mark where the webcam is
import { randomUUID } from "node:crypto";
import { readFile, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import type { Result } from "@shared/types";
import { probeMedia } from "./ffprobe";
import { runTool } from "./process";

type FrameBins = { ffmpeg: string; ffprobe: string };
type Frame = { dataUrl: string; width: number; height: number };

const FRAME_WIDTH = 960;
const MESSAGES = { unreadable: "Couldn't read a frame from this video." };

function frameArgs(source: string, atSec: number, out: string): string[] {
  return ["-hide_banner", "-loglevel", "error", "-ss", atSec.toFixed(3), "-i", source, "-frames:v", "1", "-vf", `scale=${FRAME_WIDTH}:-2`, "-q:v", "4", "-y", out];
}

// `at` is 0–1 of the duration; the JPEG goes through a temp file because runTool reads text, not bytes
async function grabFrame(bins: FrameBins, source: string, at: number, tempDir: string, signal = new AbortController().signal): Promise<Result<Frame>> {
  const info = await stat(source).catch(() => undefined);
  if (!info?.isFile()) return { ok: false, message: MESSAGES.unreadable };
  const probed = await probeMedia(bins.ffprobe, source, { signal });
  if (!probed.ok) return { ok: false, message: MESSAGES.unreadable };
  const { durationSec, video } = probed.info;
  const atSec = Math.max(0, Math.min(durationSec - 0.5, Math.min(1, Math.max(0, at)) * durationSec));
  const out = join(tempDir, `clipper-frame-${randomUUID()}.jpg`);
  try {
    const result = await runTool(bins.ffmpeg, frameArgs(source, atSec, out), { signal });
    if (result.exitCode !== 0) return { ok: false, message: MESSAGES.unreadable };
    const jpeg = await readFile(out);
    return { ok: true, dataUrl: `data:image/jpeg;base64,${jpeg.toString("base64")}`, width: video.width, height: video.height };
  } catch {
    return { ok: false, message: MESSAGES.unreadable };
  } finally {
    await rm(out, { force: true });
  }
}

export { frameArgs, grabFrame, MESSAGES as FRAME_MESSAGES };
export type { Frame, FrameBins };
