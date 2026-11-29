import { parseFrameRate } from "../../media";
import type { ProxyEncoder } from "../render/encoders";

type IngestArgsInput = {
  source: string;
  audioOut: string; // the .tmp names; ingest renames them when ffmpeg succeeds
  proxyOut: string;
  videoStream: number; // absolute stream indexes from probe.json
  audioStream: number;
  frameRate: string; // ffprobe's rational, e.g. "30000/1001"
  audioChannels: number;
  proxyEncoder?: ProxyEncoder; // libx264 when the build has it (dev); the shipped LGPL build has only OpenH264
};

const PROXY_HEIGHT = 480;
const PROXY_MAX_FPS = 30;

// R6: the proxy is constant frame rate; a keyframe at least every second makes scrubbing smooth
function proxyFrameRate(frameRate: string) {
  const fps = parseFrameRate(frameRate) ?? PROXY_MAX_FPS;
  if (fps > PROXY_MAX_FPS) return { rate: String(PROXY_MAX_FPS), gop: PROXY_MAX_FPS };
  return { rate: frameRate, gop: Math.max(1, Math.floor(fps)) };
}

// OpenH264 has no CRF; 1.5 Mbit/s keeps a 480p preview sharp enough to judge clips
const PROXY_VIDEO: Record<ProxyEncoder, string[]> = {
  libx264: ["-preset", "veryfast", "-crf", "28"],
  libopenh264: ["-rc_mode", "quality", "-b:v", "1500k", "-maxrate", "2M"],
};

// SPEC-030 R3: one decode writes both outputs; the .tmp names need an explicit -f
function ingestArgs(input: IngestArgsInput): string[] {
  const { rate, gop } = proxyFrameRate(input.frameRate);
  const encoder = input.proxyEncoder ?? "libx264";
  const audio = `0:${input.audioStream}`;
  return [
    "-i", input.source,
    // pads silence where the audio starts late, so WAV time 0 is video time 0 for every later stage
    "-map", audio, "-af", "aresample=async=1:first_pts=0", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le",
    "-f", "wav", input.audioOut,
    // ffmpeg applies rotation metadata before -vf (R5); -2 keeps the width even
    "-map", `0:${input.videoStream}`, "-map", audio, "-vf", `fps=${rate},scale=-2:${PROXY_HEIGHT}`, "-pix_fmt", "yuv420p",
    "-c:v", encoder, ...PROXY_VIDEO[encoder], "-g", String(gop),
    // the review preview plays this file: fill audio gaps here too, or it drifts like the render did
    "-af", "aresample=async=1:first_pts=0", "-c:a", "aac", "-b:a", "96k", ...(input.audioChannels > 2 ? ["-ac", "2"] : []),
    "-movflags", "+faststart", "-f", "mp4", input.proxyOut,
  ];
}

export { ingestArgs, proxyFrameRate };
export type { IngestArgsInput };
