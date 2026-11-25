import { FfprobeOutputSchema } from "@shared/schemas";
import type { FfprobeOutput, Probe } from "@shared/schemas";
import { runTool } from "./process";

type FfprobeStream = FfprobeOutput["streams"][number];

// probe.json without what ingest adds itself (schemaVersion, file size)
type ProbeInfo = Omit<Probe, "schemaVersion" | "sizeBytes">;

type ProbeResult =
  | { ok: true; info: ProbeInfo; frameRate: string } // frameRate: the rational the average fps came from
  | { ok: false; reason: "unreadable" | "noAudio"; detail?: string };

// ffprobe prints rates as "30000/1001"; "0/0" means unknown
function parseFrameRate(rate: string | undefined): number | undefined {
  if (rate === undefined) return undefined;
  const [num, den = "1"] = rate.split("/");
  const value = Number(num) / Number(den);
  return Number.isFinite(value) && value > 0 ? value : undefined;
}

// the default stream of a kind, else the first one; v1 uses one audio track (SPEC-030 non-goals)
function pickStream(streams: FfprobeStream[]) {
  return streams.find((stream) => stream.disposition?.default === 1) ?? streams[0];
}

// display-matrix degrees counter-clockwise; old files carry a clockwise "rotate" tag instead
function rotationOf(stream: FfprobeStream) {
  const matrix = stream.side_data_list?.find((data) => data.rotation !== undefined)?.rotation;
  const degrees = matrix ?? -Number(stream.tags?.rotate ?? 0);
  if (!Number.isFinite(degrees)) return 0;
  return ((Math.round(degrees) % 360) + 360) % 360;
}

// SPEC-030 R1/R5: maps ffprobe's JSON to probe.json fields; displayed size has rotation applied
function parseProbe(json: unknown): ProbeResult {
  const parsed = FfprobeOutputSchema.safeParse(json);
  if (!parsed.success) return { ok: false, reason: "unreadable", detail: "ffprobe output doesn't match its schema" };
  const { streams, format } = parsed.data;

  // cover art in music files shows up as a one-frame "video" stream
  const video = pickStream(streams.filter((stream) => stream.codec_type === "video" && stream.disposition?.attached_pic !== 1));
  const audio = pickStream(streams.filter((stream) => stream.codec_type === "audio"));
  if (!video) return { ok: false, reason: "unreadable", detail: "no video stream" };
  if (!audio) return { ok: false, reason: "noAudio" };

  const durationSec = Number(format.duration);
  const frameRate = [video.avg_frame_rate, video.r_frame_rate].find((rate) => parseFrameRate(rate) !== undefined);
  const fps = parseFrameRate(frameRate);
  const sampleRate = Number(audio.sample_rate);
  const { width = 0, height = 0, codec_name: videoCodec } = video;
  if (!(durationSec > 0) || frameRate === undefined || fps === undefined || width <= 0 || height <= 0 || !videoCodec) {
    return { ok: false, reason: "unreadable", detail: "missing duration, frame rate, size or codec" };
  }
  if (!Number.isInteger(sampleRate) || sampleRate <= 0 || !audio.channels || !audio.codec_name) {
    return { ok: false, reason: "unreadable", detail: "missing audio sample rate, channels or codec" };
  }

  const rotation = rotationOf(video);
  const sideways = Math.round(rotation / 90) % 2 === 1;
  return {
    ok: true,
    info: {
      durationSec,
      container: format.format_name,
      video: {
        streamIndex: video.index,
        width: sideways ? height : width,
        height: sideways ? width : height,
        fps,
        codec: videoCodec,
        rotation,
      },
      audio: { streamIndex: audio.index, codec: audio.codec_name, sampleRate, channels: audio.channels },
    },
    frameRate,
  };
}

// SPEC-030 R1: one ffprobe run, JSON out; any failure is "unreadable"
async function probeMedia(bin: string, path: string, options: { signal: AbortSignal }): Promise<ProbeResult> {
  const result = await runTool(bin, ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", path], {
    signal: options.signal,
  });
  if (result.exitCode !== 0) return { ok: false, reason: "unreadable", detail: result.stderr.trim() };
  let json: unknown;
  try {
    json = JSON.parse(result.stdout);
  } catch {
    return { ok: false, reason: "unreadable", detail: "ffprobe printed invalid JSON" };
  }
  return parseProbe(json);
}

export { parseFrameRate, parseProbe, probeMedia };
export type { ProbeInfo, ProbeResult };
