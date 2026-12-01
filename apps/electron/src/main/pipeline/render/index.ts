import { copyFile, mkdir, rm } from "node:fs/promises";
import { dirname, relative } from "node:path";
import { ClipsSchema, ExportMetaSchema, ProbeSchema, ReframeSchema } from "@shared/schemas";
import type { ExportMeta, Preset } from "@shared/schemas";
import type { Bins } from "../../media";
import { runFfmpeg } from "../../media";
import { applyEdits, errorCode, readEdits, readJsonFile, replaceFile, sourceFilePath, writeJsonAtomic, writeTextAtomic } from "../project";
import type { Stage, StageContext } from "../stage";
import { chooseEncoder } from "./encoders";
import type { Encoder } from "./encoders";
import { cropCommands, renderArgs, thumbnailArgs } from "./ffmpegArgs";
import { renderKey, selectPresets } from "./presets";

type RenderDeps = {
  bins: Pick<Bins, "ffmpeg">;
  fontsDir: string;
  presets: Preset[];
  chooseEncoder?: (ffmpeg: string, signal: AbortSignal) => Promise<Encoder | undefined>; // tests pin one
};

const MESSAGES = {
  noProbe: "The ingest results are missing or damaged. Run ingest again (--force ingest).",
  noClips: "The clip list is missing or damaged. Run snap again (--force snap).",
  noClip: (id: string) => `Clip ${id} is not in the clip list. Run snap again (--force snap).`,
  noPresets: "None of this project's platforms are known. Check resources/presets.json.",
  noEncoder: "ffmpeg can't encode H.264 on this PC. Run \"npm run check:bins\" to check the ffmpeg build.",
  failed: (id: string) => `Rendering clip ${id} failed. See the job log for ffmpeg's message.`,
  diskFull: "Not enough disk space to save the clip.",
  cuts: (id: string) => `Clip ${id} has cuts inside it; this version can't render those yet. Undo the cuts or reset the clip.`,
};

function lastLines(text: string) {
  return text.trim().split(/\r?\n/).slice(-3).join(" | ");
}

// R7: ffmpeg writes <file>.tmp; it only takes the real name once complete, and is removed otherwise
async function encode(deps: RenderDeps, ctx: StageContext, args: (out: string) => string[], out: string, durationSec: number, onProgress?: (fraction: number) => void) {
  const tmp = `${out}.tmp`;
  try {
    const result = await runFfmpeg(deps.bins.ffmpeg, args(tmp), { signal: ctx.signal, durationSec, onProgress });
    if (!result.ok) {
      ctx.log.warn(`ffmpeg stopped with exit code ${result.exitCode}: ${lastLines(result.stderr)}`);
      return result.diskFull ? "diskFull" : "failed";
    }
    await replaceFile(tmp, out);
    return "ok";
  } catch (error) {
    if (errorCode(error) === "ENOSPC") return "diskFull";
    throw error;
  } finally {
    await rm(tmp, { force: true });
  }
}

async function runRender(deps: RenderDeps, ctx: StageContext, clipId: string) {
  const { dir, project, signal, log } = ctx;
  const probe = await readJsonFile(dir.probe, ProbeSchema, log);
  if (!probe) throw new Error(MESSAGES.noProbe);
  const clips = await readJsonFile(dir.clips, ClipsSchema, log);
  if (!clips) throw new Error(MESSAGES.noClips);
  const listed = clips.clips.find((item) => item.id === clipId);
  const clip = listed && applyEdits(listed, await readEdits(dir, clipId, log)); // SPEC-150: the user's edits win
  if (!clip) throw new Error(MESSAGES.noClip(clipId));
  // SPEC-210: one range only until SPEC-220's multi-segment render; refusing beats a silent mismatch
  if ((clip.edits?.main.length ?? 1) > 1) throw new Error(MESSAGES.cuts(clipId));
  const presets = selectPresets(project.settings.presets, deps.presets);
  if (presets.length === 0) throw new Error(MESSAGES.noPresets);
  const encoder = await (deps.chooseEncoder ?? chooseEncoder)(deps.bins.ffmpeg, signal);
  if (!encoder) throw new Error(MESSAGES.noEncoder);

  const durationSec = clip.end - clip.start;
  // SPEC-080: the clip's layout; an M1 project (or a stale file for another source size) keeps the centre crop
  let reframe = await readJsonFile(dir.reframe(clipId), ReframeSchema, log);
  if (reframe && (reframe.sourceWidth !== probe.video.width || reframe.sourceHeight !== probe.video.height)) {
    log.warn(`Reframe ${clipId} was made for another video size; using a centred crop. Run reframe again (--force reframe).`);
    reframe = undefined;
  }
  const moving = reframe?.layout === "fill" && (reframe.crops[0]?.keyframes.length ?? 0) > 1 ? reframe.crops[0] : undefined;
  if (moving) await writeTextAtomic(dir.reframeCmd(clipId), cropCommands(moving.keyframes, durationSec));
  await mkdir(dirname(dir.exportVideo(clipId, presets[0]?.id ?? "youtube-shorts")), { recursive: true }); // ffmpeg won't create it
  const rendered = new Map<string, string>(); // render key → file already encoded this run
  const outputs: string[] = [];
  const files: ExportMeta["files"] = [];
  for (const [index, preset] of presets.entries()) {
    const video = dir.exportVideo(clipId, preset.id);
    const thumbnail = dir.exportThumb(clipId, preset.id);
    const key = renderKey(preset, probe.video.fps);
    const same = rendered.get(key);
    if (same) {
      // identical settings: one encode serves both (Open questions)
      await copyFile(same, `${video}.tmp`);
      await replaceFile(`${video}.tmp`, video);
    } else {
      const status = await encode(deps, ctx, (out) => renderArgs({
        source: sourceFilePath(dir, project),
        start: clip.start,
        end: clip.end,
        videoStream: probe.video.streamIndex,
        audioStream: probe.audio.streamIndex,
        width: probe.video.width,
        height: probe.video.height,
        fps: probe.video.fps,
        assPath: dir.captions(clipId),
        fontsDir: deps.fontsDir,
        preset,
        encoder,
        out,
        ...(reframe ? { reframe } : {}),
        ...(moving ? { cropScript: dir.reframeCmd(clipId) } : {}),
      }), video, durationSec, (fraction) => ctx.progress((index + fraction) / presets.length));
      if (status !== "ok") throw new Error(status === "diskFull" ? MESSAGES.diskFull : MESSAGES.failed(clipId));
      rendered.set(key, video);
    }
    const thumbStatus = await encode(deps, ctx, (out) => thumbnailArgs(video, out), thumbnail, 1);
    if (thumbStatus !== "ok") throw new Error(thumbStatus === "diskFull" ? MESSAGES.diskFull : MESSAGES.failed(clipId));
    outputs.push(video, thumbnail);
    files.push({ presetId: preset.id, video: relative(dir.dir, video).replace(/\\/g, "/"), thumbnail: relative(dir.dir, thumbnail).replace(/\\/g, "/") });
    ctx.progress((index + 1) / presets.length);
  }

  const meta: ExportMeta = {
    schemaVersion: 1,
    clipId,
    language: project.language,
    title: clip.title.normalize("NFC"),
    hook: clip.hook.normalize("NFC"),
    start: clip.start,
    end: clip.end,
    files,
  };
  await writeJsonAtomic(dir.exportMeta(clipId), ExportMetaSchema.parse(meta));
  log.info(`Render ${clipId}: ${presets.length} preset(s), ${rendered.size} encode(s) with ${encoder}`);
  return { outputs: [...outputs, dir.exportMeta(clipId)] };
}

// SPEC-100 M1: center-cropped, captioned 1080×1920 MP4s per platform preset
function createRenderStage(deps: RenderDeps): Stage {
  return {
    name: "render",
    version: 4, // SPEC-080 layouts; audio gaps filled (A/V sync); SPEC-085 gaming placements
    perClip: true,
    readsSource: true,
    settingsKey: (project) => ({ presets: selectPresets(project.settings.presets, deps.presets) }),
    run: (ctx, clipId) => (clipId === undefined ? Promise.reject(new Error("render runs per clip")) : runRender(deps, ctx, clipId)),
  };
}

export { createRenderStage, MESSAGES };
export type { RenderDeps };
