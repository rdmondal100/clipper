import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { PresetsFileSchema } from "@shared/schemas";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runTool } from "../../media";
import { silentLogger } from "../log";
import { readJsonFile } from "../project";
import { renderArgs } from "./ffmpegArgs";

// SPEC-100 R2: audio and video stay in sync, also for stream recordings whose audio starts late
// and whose frame rate varies (OBS / Twitch VODs). A flash and a beep happen together at 5.0 s.
const APP_DIR = join(import.meta.dirname, "..", "..", "..", "..");
const EXE = process.platform === "win32" ? ".exe" : "";
const BIN_DIR = process.env.CLIPPER_BIN_DIR ? resolve(process.env.CLIPPER_BIN_DIR) : join(APP_DIR, "resources", "bin", "win-x64");
const FFMPEG = join(BIN_DIR, `ffmpeg${EXE}`);

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "clipper-sync-"));
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function ffmpeg(args: string[]) {
  const result = await runTool(FFMPEG, ["-hide_banner", "-nostdin", "-v", "error", "-y", ...args]);
  expect(result.exitCode, result.stderr).toBe(0);
}

// first frame (s) whose average brightness jumps, and first audio sample (s) above the noise
async function eventTimes(video: string, withAudio = true) {
  await ffmpeg(["-i", video, "-vf", "scale=8:8,format=gray", "-map", "0:v", "-fps_mode", "passthrough", "-f", "rawvideo", join(dir, "y.raw"), ...(withAudio ? ["-map", "0:a", "-ac", "1", "-ar", "8000", "-f", "s16le", join(dir, "a.raw")] : [])]);
  const frames = await readFile(join(dir, "y.raw"));
  const ptsList = await runTool(FFMPEG, ["-hide_banner", "-nostdin", "-i", video, "-vf", "showinfo", "-f", "null", "-"], { stderrLimit: 20_000_000 });
  const times = [...ptsList.stderr.matchAll(/pts_time:\s*([\d.]+)/g)].map((match) => Number(match[1]));
  let flash = -1;
  for (let index = 0; index < frames.length / 64; index += 1) {
    let sum = 0;
    for (let k = 0; k < 64; k += 1) sum += frames[index * 64 + k] ?? 0;
    if (sum / 64 > 200) {
      flash = times[index] ?? -1;
      break;
    }
  }
  if (!withAudio) return { flash, beep: -1 };
  const audio = await readFile(join(dir, "a.raw"));
  let beep = -1;
  for (let index = 0; index < audio.length / 2; index += 1) {
    if (Math.abs(audio.readInt16LE(index * 2)) > 8000) {
      beep = index / 8000;
      break;
    }
  }
  return { flash, beep };
}

describe.skipIf(!existsSync(FFMPEG))("render keeps audio and video in sync (real ffmpeg)", () => {
  it("lines up a flash and a beep within one frame, with late-starting audio, an audio gap and a variable frame rate", async () => {
    // video: dark, white at 5.0–5.2 s; every 5th frame dropped between 2 and 7 s (VFR, like a lagging stream)
    const video = join(dir, "v.mkv");
    await ffmpeg([
      "-f", "lavfi", "-i", "color=c=0x202020:s=640x360:r=30:d=10",
      "-vf", "drawbox=c=white:t=fill:enable='between(t,5,5.2)',select='not(between(t,2,7)*eq(mod(n,5),0))'",
      "-fps_mode", "vfr", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", video,
    ]);
    const probe = await runTool(FFMPEG, ["-hide_banner", "-i", video, "-vf", "showinfo", "-f", "null", "-"], { stderrLimit: 20_000_000 });
    const flashAt = [...probe.stderr.matchAll(/pts_time:\s*([\d.]+)/g)].map((m) => Number(m[1]));
    // where the flash really is after the jitter: the beep goes exactly there
    const frames = await eventTimes(video, false);
    const at = frames.flash;
    expect(at).toBeGreaterThan(4);
    // audio: silence with a beep at the flash; the stream starts 0.3 s late (offset in the container)
    const source = join(dir, "source.mkv");
    await ffmpeg([
      "-i", video,
      "-itsoffset", "0.3", "-f", "lavfi", "-i", `aevalsrc='if(between(t+0.3,${at},${at + 0.2}),0.8*sin(2*PI*1000*t),0)':s=48000:d=9.7`,
      // dropped audio packets: 0.5 s missing at 3–3.5 s (timestamps jump), as in a lagging stream
      "-af", "aselect='not(between(t,2.7,3.2))',asetnsamples=1024",
      "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-c:a", "aac", source,
    ]);
    expect(flashAt.length).toBeGreaterThan(0);

    const presets = (await readJsonFile(join(APP_DIR, "resources", "presets.json"), PresetsFileSchema, silentLogger))?.presets ?? [];
    const preset = presets.find((item) => item.id === "youtube-shorts");
    if (!preset) throw new Error("no preset");
    const ass = join(dir, "c.ass");
    await writeFile(ass, "[Script Info]\nScriptType: v4.00+\nPlayResX: 1080\nPlayResY: 1920\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\nStyle: Caption,Arial,72,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,6,0,2,60,60,420,1\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n");
    const out = join(dir, "clip.mp4");
    const start = 2.5;
    await ffmpeg(renderArgs({
      source, start, end: 8.5, videoStream: 0, audioStream: 1, width: 640, height: 360, fps: 30,
      assPath: ass, fontsDir: join(APP_DIR, "resources", "fonts"), preset, encoder: "libx264", out,
    }));
    const { flash, beep } = await eventTimes(out);
    expect(Math.abs(flash - (at - start))).toBeLessThanOrEqual(1 / 30 + 0.01);
    expect(Math.abs(beep - flash)).toBeLessThanOrEqual(1 / 30 + 0.01);
  }, 120_000);
});
