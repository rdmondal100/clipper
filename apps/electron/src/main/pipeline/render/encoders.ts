import { runTool } from "../../media";

// R1: hardware first; libx264 is the software fallback while ADR-0006 is open (any build in M0–M4)
const ENCODER_ORDER = ["h264_nvenc", "h264_qsv", "h264_amf", "libx264"] as const;

type Encoder = (typeof ENCODER_ORDER)[number];

// quality settings per encoder, roughly matched to libx264 CRF 20 (tuned in SPEC-180)
const ENCODER_ARGS: Record<Encoder, string[]> = {
  h264_nvenc: ["-preset", "p5", "-tune", "hq", "-rc", "vbr", "-cq", "21", "-b:v", "0", "-pix_fmt", "yuv420p"],
  h264_qsv: ["-preset", "medium", "-global_quality", "21", "-pix_fmt", "nv12"], // QuickSync takes nv12 only
  h264_amf: ["-quality", "quality", "-rc", "cqp", "-qp_i", "20", "-qp_p", "22", "-pix_fmt", "yuv420p"],
  libx264: ["-preset", "medium", "-crf", "20", "-pix_fmt", "yuv420p"],
};

function encoderArgs(encoder: Encoder) {
  return ["-c:v", encoder, "-profile:v", "high", ...ENCODER_ARGS[encoder]];
}

type TestEncode = (encoder: Encoder) => Promise<boolean>;

// R1: listed in `ffmpeg -encoders` isn't enough (no GPU, old driver), so encode one real second
function ffmpegTestEncode(ffmpeg: string, signal?: AbortSignal): TestEncode {
  return async (encoder) => {
    const args = ["-hide_banner", "-nostdin", "-v", "error", "-f", "lavfi", "-i", "color=c=black:s=1080x1920:r=30:d=1", ...encoderArgs(encoder), "-f", "null", "-"];
    try {
      return (await runTool(ffmpeg, args, { signal })).exitCode === 0;
    } catch (error) {
      if (signal?.aborted) throw error;
      return false;
    }
  };
}

// the first encoder that passes its test encode; undefined when none does
async function pickEncoder(testEncode: TestEncode): Promise<Encoder | undefined> {
  for (const encoder of ENCODER_ORDER) {
    if (await testEncode(encoder)) return encoder;
  }
  return undefined;
}

// R1: tested once per ffmpeg binary for the life of the process
const cache = new Map<string, Promise<Encoder | undefined>>();

function chooseEncoder(ffmpeg: string, signal?: AbortSignal): Promise<Encoder | undefined> {
  let found = cache.get(ffmpeg);
  if (!found) {
    found = pickEncoder(ffmpegTestEncode(ffmpeg, signal));
    cache.set(ffmpeg, found);
    found.catch(() => cache.delete(ffmpeg)); // a cancelled check runs again next time
  }
  return found;
}

export { chooseEncoder, ENCODER_ORDER, encoderArgs, ffmpegTestEncode, pickEncoder };
export type { Encoder, TestEncode };
