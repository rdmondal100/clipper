import { existsSync } from "node:fs";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { ExportMetaSchema, PresetsFileSchema } from "@shared/schemas";
import type { Clip, Preset, PresetId } from "@shared/schemas";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { probeMedia, runTool } from "../../media";
import { writeAss } from "../captions/ass";
import { silentLogger } from "../log";
import { createProject, readJsonFile, writeJsonAtomic, writeTextAtomic } from "../project";
import type { ProjectPaths } from "../project";
import { createRunner } from "../runner";
import { createRenderStage, MESSAGES } from ".";
import type { RenderDeps } from ".";

const APP_DIR = join(import.meta.dirname, "..", "..", "..", "..");
const EXE = process.platform === "win32" ? ".exe" : "";
const BIN_DIR = process.env.CLIPPER_BIN_DIR ? resolve(process.env.CLIPPER_BIN_DIR) : join(APP_DIR, "resources", "bin", "win-x64");
const bins = { ffmpeg: join(BIN_DIR, `ffmpeg${EXE}`), ffprobe: join(BIN_DIR, `ffprobe${EXE}`) };
const HAVE_BINS = existsSync(bins.ffmpeg) && existsSync(bins.ffprobe);
const FONTS_DIR = join(APP_DIR, "resources", "fonts");
const SOURCE_SEC = 8;

let root: string;
let source: string;
let presets: Preset[];

// the folder name has a space, an apostrophe, a comma and Bangla, so filter-path escaping is exercised
beforeAll(async () => {
  if (!HAVE_BINS) return;
  root = await mkdtemp(join(tmpdir(), "clipper-render-"));
  source = join(root, "source video.mp4");
  const made = await runTool(bins.ffmpeg, [
    "-hide_banner", "-nostdin", "-v", "error", "-y",
    "-f", "lavfi", "-i", `testsrc2=s=1920x1080:r=30:d=${SOURCE_SEC}`,
    "-f", "lavfi", "-i", `sine=frequency=440:sample_rate=48000:duration=${SOURCE_SEC}`,
    "-af", "volume=-12dB", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", source,
  ]);
  expect(made.exitCode, made.stderr).toBe(0);
  presets = (await readJsonFile(join(APP_DIR, "resources", "presets.json"), PresetsFileSchema, silentLogger))?.presets ?? [];
}, 60_000);

afterAll(async () => {
  if (root) await rm(root, { recursive: true, force: true });
});

const CLIP: Clip = { id: "c01", candidateId: "c01", start: 2, end: 7, firstSegment: 0, lastSegment: 1, title: "আজকের কথা", hook: "শুনুন", total: 80, flags: [] };

async function projectWith(presetIds: PresetId[], clip: Clip = CLIP) {
  const { paths } = await createProject({
    root: join(root, "it's a test, ভিডিও"),
    sourcePath: source,
    language: "bn",
    settings: { clipCount: 3, minSec: 1, maxSec: 60, presets: presetIds },
  });
  await writeJsonAtomic(paths.probe, {
    schemaVersion: 1,
    durationSec: SOURCE_SEC,
    container: "mov,mp4,m4a,3gp,3g2,mj2",
    sizeBytes: 1,
    video: { streamIndex: 0, width: 1920, height: 1080, fps: 30, codec: "h264", rotation: 0 },
    audio: { streamIndex: 1, codec: "aac", sampleRate: 48000, channels: 1 },
  });
  await writeJsonAtomic(paths.clips, { schemaVersion: 1, clips: [clip] });
  const pages = [{ start: 0, end: clip.end - clip.start, lines: ["ক্ষমা করবেন,", "আমি স্ট্রেস নিচ্ছি না।"] }];
  await writeTextAtomic(paths.captions(clip.id), writeAss(pages, { lang: "bn", marginV: 420, marginSide: 60 }));
  return paths;
}

function render(paths: ProjectPaths, deps: Partial<RenderDeps> = {}, signal = new AbortController().signal) {
  const stage = createRenderStage({ bins, fontsDir: FONTS_DIR, presets, ...deps });
  return createRunner({ stages: [stage], log: silentLogger }).run(paths.dir, { signal });
}

// top-level MP4 boxes in file order
async function topLevelBoxes(path: string) {
  const data = await readFile(path);
  const boxes: string[] = [];
  for (let offset = 0; offset + 8 <= data.length; ) {
    let size = data.readUInt32BE(offset);
    if (size === 1) size = Number(data.readBigUInt64BE(offset + 8));
    boxes.push(data.toString("latin1", offset + 4, offset + 8));
    if (size < 8) break;
    offset += size;
  }
  return boxes;
}

async function integratedLoudness(path: string) {
  const result = await runTool(bins.ffmpeg, ["-hide_banner", "-nostdin", "-i", path, "-af", "ebur128", "-f", "null", "-"]);
  const matches = [...result.stderr.matchAll(/I:\s+(-?[\d.]+) LUFS/g)];
  return Number(matches.at(-1)?.[1]);
}

describe.skipIf(!HAVE_BINS)("render with real ffmpeg (skipped when the binaries are missing)", () => {
  it("writes a 1080×1920 MP4 per preset with audio, faststart, target loudness, a thumbnail and meta.json", async () => {
    const paths = await projectWith(["youtube-shorts", "tiktok"]);
    const result = await render(paths);
    expect(result, JSON.stringify(result)).toMatchObject({ ok: true });

    for (const presetId of ["youtube-shorts", "tiktok"] as const) {
      const video = paths.exportVideo("c01", presetId);
      const probed = await probeMedia(bins.ffprobe, video, { signal: new AbortController().signal });
      expect(probed.ok).toBe(true);
      if (!probed.ok) return;
      expect([probed.info.video.width, probed.info.video.height]).toEqual([1080, 1920]);
      expect(Math.abs(probed.info.durationSec - (CLIP.end - CLIP.start))).toBeLessThanOrEqual(0.1);
      expect(probed.info.audio.sampleRate).toBe(48000);
      const boxes = await topLevelBoxes(video);
      expect(boxes.indexOf("moov")).toBeGreaterThanOrEqual(0);
      expect(boxes.indexOf("moov")).toBeLessThan(boxes.indexOf("mdat"));
      expect(existsSync(paths.exportThumb("c01", presetId))).toBe(true);
    }
    expect(Math.abs((await integratedLoudness(paths.exportVideo("c01", "youtube-shorts"))) - -14)).toBeLessThanOrEqual(2);

    const meta = await readJsonFile(paths.exportMeta("c01"), ExportMetaSchema, silentLogger);
    expect(meta).toMatchObject({ clipId: "c01", language: "bn", title: "আজকের কথা", hook: "শুনুন", start: 2, end: 7 });
    expect(meta?.files.map((file) => file.video)).toEqual(["exports/c01_youtube-shorts.mp4", "exports/c01_tiktok.mp4"]);
    expect((await readdir(join(paths.dir, "exports"))).filter((name) => name.endsWith(".tmp"))).toEqual([]);
  }, 120_000);

  it("removes the partial MP4 when cancelled", async () => {
    const paths = await projectWith(["youtube-shorts"], { ...CLIP, start: 0, end: SOURCE_SEC });
    const controller = new AbortController();
    const tmp = `${paths.exportVideo("c01", "youtube-shorts")}.tmp`;
    const running = render(paths, { chooseEncoder: async () => "libx264" }, controller.signal);
    for (let tries = 0; tries < 4000 && !existsSync(tmp); tries += 1) await sleep(5);
    expect(existsSync(tmp)).toBe(true);
    controller.abort();
    const result = await running;
    expect(result.ok).toBe(false);
    expect(existsSync(tmp)).toBe(false);
    expect(existsSync(paths.exportVideo("c01", "youtube-shorts"))).toBe(false);
  }, 60_000);

  it("fails clearly when no encoder works", async () => {
    const paths = await projectWith(["youtube-shorts"]);
    const result = await render(paths, { chooseEncoder: async () => undefined });
    expect(JSON.stringify(result)).toContain(MESSAGES.noEncoder.replace(/"/g, '\\"'));
  }, 30_000);
});
