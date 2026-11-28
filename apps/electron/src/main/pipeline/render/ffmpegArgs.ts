import type { Preset } from "@shared/schemas";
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

// R3: crop → scale → captions → frame rate cap; the cap only applies when the source is faster
function videoFilter(input: RenderArgsInput) {
  const { preset } = input;
  const filters = [
    centerCrop(input.width, input.height),
    `scale=${preset.width}:${preset.height}:flags=lanczos`,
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
    "-af", `loudnorm=I=${preset.loudnessLUFS}:TP=${TRUE_PEAK}:LRA=${LOUDNESS_RANGE}`,
    "-c:a", "aac", "-b:a", "192k", "-ar", String(AUDIO_RATE), "-ac", "2",
    "-map_metadata", "-1", "-map_chapters", "-1",
    "-movflags", "+faststart", "-f", "mp4", input.out,
  ];
}

// the thumbnail: one frame 0.5 s into the rendered clip
function thumbnailArgs(video: string, out: string): string[] {
  return ["-ss", "0.5", "-i", video, "-frames:v", "1", "-q:v", "3", "-f", "image2", out];
}

export { centerCrop, filterPath, renderArgs, thumbnailArgs };
export type { RenderArgsInput };
