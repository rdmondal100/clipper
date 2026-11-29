import { BORDER, facecamPanels, isCorner } from "@shared/facecam";
import type { Preset, Reframe } from "@shared/schemas";
import { xAt } from "@shared/reframe";
import { encoderArgs } from "./encoders";
import type { Encoder } from "./encoders";

type RenderArgsInput = {
  source: string;
  start: number; // clip edges on the source timeline (SPEC-070)
  end: number;
  videoStream: number; // absolute stream indexes from probe.json
  audioStream: number;
  width: number; // displayed source size, rotation applied (ffmpeg rotates before -vf)
  height: number;
  fps: number;
  assPath: string;
  fontsDir: string;
  preset: Preset;
  encoder: Encoder;
  out: string; // the .tmp name; render renames it when ffmpeg succeeds
  reframe?: Reframe; // SPEC-080; absent: the M1 centre crop
  cropScript?: string; // SPEC-080 R9: sendcmd file for a moving fill crop
};

const AUDIO_RATE = 48000;
const TRUE_PEAK = -1.5;
const LOUDNESS_RANGE = 11;

function even(value: number) {
  return Math.max(2, 2 * Math.floor(value / 2));
}

// ffmpeg-filters "Notes on filtergraph escaping": first the option value, then the filtergraph.
// Forward slashes keep Windows paths free of backslashes; the drive colon still needs escaping
function filterPath(path: string) {
  const value = path.replace(/\\/g, "/").replace(/[\\':]/g, (char) => `\\${char}`);
  return value.replace(/[\\'[\],;]/g, (char) => `\\${char}`);
}

// R3: the largest centred 9:16 window of the source
function centerCrop(width: number, height: number) {
  const cropWidth = even(Math.min(width, (height * 9) / 16));
  const cropHeight = even(Math.min(height, (width * 16) / 9));
  return `crop=${cropWidth}:${cropHeight}`;
}

function seconds(value: number) {
  return value.toFixed(3);
}

// SPEC-080 R9: one "crop x" command per change, 30 steps a second, piecewise-linear between keyframes
function cropCommands(keyframes: Reframe["crops"][number]["keyframes"], durationSec: number) {
  const lines: string[] = [];
  let last: number | undefined;
  for (let step = 0; step <= Math.ceil(durationSec * 30); step += 1) {
    const t = step / 30;
    const x = xAt(keyframes, t);
    if (x !== last) lines.push(`${t.toFixed(3)} crop x ${x};`);
    last = x;
  }
  return `${lines.join("\n")}\n`;
}

// SPEC-080 R9: the layout part of the filtergraph, ending at the preset size
function layoutFilter(input: RenderArgsInput) {
  const { preset, reframe } = input;
  const scale = (width: number, height: number) => `scale=${width}:${height}:flags=lanczos`;
  const [first, second] = reframe?.crops ?? [];
  if (reframe?.layout === "split" && first && second) {
    const crop = (item: typeof first) => `crop=${item.width}:${item.height}:${item.keyframes[0]?.x ?? 0}:${item.y}`;
    const half = preset.height / 2;
    return `split=2[top][bottom];[top]${crop(first)},${scale(preset.width, half)}[t];[bottom]${crop(second)},${scale(preset.width, half)}[b];[t][b]vstack`;
  }
  // SPEC-080 R12 / SPEC-085 R6, R8: the cam stacked on top or at the bottom, or a bordered bubble in a corner
  if (reframe?.layout === "facecam" && first && second) {
    const crop = (item: typeof first) => `crop=${item.width}:${item.height}:${item.keyframes[0]?.x ?? 0}:${item.y}`;
    const placement = reframe.placement ?? "top";
    const { cam, game } = facecamPanels(placement, { width: preset.width, height: preset.height, safeBottom: preset.captionSafe.bottom });
    if (isCorner(placement)) {
      const bubble = `${scale(cam.width - 2 * BORDER, cam.height - 2 * BORDER)},pad=${cam.width}:${cam.height}:${BORDER}:${BORDER}:white`;
      return `split=2[cam][game];[cam]${crop(first)},${bubble}[c];[game]${crop(second)},${scale(game.width, game.height)}[g];[g][c]overlay=${cam.x}:${cam.y}`;
    }
    const stack = placement === "top" ? "[c][g]vstack" : "[g][c]vstack";
    return `split=2[cam][game];[cam]${crop(first)},${scale(cam.width, cam.height)}[c];[game]${crop(second)},${scale(game.width, game.height)}[g];${stack}`;
  }
  // SPEC-085 R4: gameplay only, one static crop
  if (reframe?.layout === "gameplay" && first) {
    return `crop=${first.width}:${first.height}:${first.keyframes[0]?.x ?? 0}:${first.y},${scale(preset.width, preset.height)}`;
  }
  if (reframe?.layout === "fit-blur") {
    return (
      `split=2[bg][fg];[bg]scale=${preset.width}:${preset.height}:force_original_aspect_ratio=increase,crop=${preset.width}:${preset.height},` +
      `gblur=sigma=30,eq=brightness=-0.08[blur];[fg]scale=${preset.width}:-2:flags=lanczos[front];[blur][front]overlay=(W-w)/2:(H-h)/2`
    );
  }
  if (reframe?.layout === "fill" && first) {
    const crop = `crop=${first.width}:${first.height}:${first.keyframes[0]?.x ?? 0}:${first.y}`;
    const moving = first.keyframes.length > 1 && input.cropScript;
    return [...(moving ? [`sendcmd=f=${filterPath(input.cropScript ?? "")}`] : []), crop, scale(preset.width, preset.height)].join(",");
  }
  return `${centerCrop(input.width, input.height)},${scale(preset.width, preset.height)}`;
}

// R3: layout (crop or SPEC-080 layout) → captions → frame rate cap; the cap only applies when the source is faster
function videoFilter(input: RenderArgsInput) {
  const { preset } = input;
  const filters = [
    layoutFilter(input),
    "setsar=1",
    `subtitles=filename=${filterPath(input.assPath)}:fontsdir=${filterPath(input.fontsDir)}`,
  ];
  if (input.fps > preset.maxFps) filters.push(`fps=${preset.maxFps}`);
  return filters.join(",");
}

// SPEC-100 M1: one clip for one preset. R2: input seeking with a re-encode is frame accurate and
// starts timestamps at 0, which is the clip time the .ass file uses
function renderArgs(input: RenderArgsInput): string[] {
  const { preset } = input;
  return [
    "-ss", seconds(input.start), "-to", seconds(input.end), "-i", input.source,
    "-map", `0:${input.videoStream}`, "-map", `0:${input.audioStream}`,
    "-vf", videoFilter(input),
    ...encoderArgs(input.encoder),
    // R4: single-pass loudnorm; it resamples to 192 kHz internally, so set the output rate
    // aresample first: stream recordings drop audio packets; filling those gaps with silence by
    // timestamp keeps audio in sync with the picture (without it, audio after a gap plays early)
    "-af", `aresample=async=1:first_pts=0,loudnorm=I=${preset.loudnessLUFS}:TP=${TRUE_PEAK}:LRA=${LOUDNESS_RANGE}`,
    "-c:a", "aac", "-b:a", "192k", "-ar", String(AUDIO_RATE), "-ac", "2",
    "-map_metadata", "-1", "-map_chapters", "-1",
    "-movflags", "+faststart", "-f", "mp4", input.out,
  ];
}

// the thumbnail: one frame 0.5 s into the rendered clip
function thumbnailArgs(video: string, out: string): string[] {
  return ["-ss", "0.5", "-i", video, "-frames:v", "1", "-q:v", "3", "-f", "image2", out];
}

export { centerCrop, cropCommands, filterPath, layoutFilter, renderArgs, thumbnailArgs };
export type { RenderArgsInput };
