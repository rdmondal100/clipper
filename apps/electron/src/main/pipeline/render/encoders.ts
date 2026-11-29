import { runTool } from "../../media";

// R1: hardware first; libx264 exists only in dev builds, libopenh264 is the shipped software fallback (ADR-0006)
const ENCODER_ORDER = ["h264_nvenc", "h264_qsv", "h264_amf", "libx264", "libopenh264"] as const;

type Encoder = (typeof ENCODER_ORDER)[number];

// the proxy is small, so a software encoder is fast enough and avoids GPU driver surprises (SPEC-030 R3)
const PROXY_ENCODERS = ["libx264", "libopenh264"] as const satisfies readonly Encoder[];

type ProxyEncoder = (typeof PROXY_ENCODERS)[number];

// quality settings per encoder, roughly matched to libx264 CRF 20 (tuned in SPEC-180)
const ENCODER_ARGS: Record<Encoder, string[]> = {
  h264_nvenc: ["-preset", "p5", "-tune", "hq", "-rc", "vbr", "-cq", "21", "-b:v", "0", "-pix_fmt", "yuv420p"],
  h264_qsv: ["-preset", "medium", "-global_quality", "21", "-pix_fmt", "nv12"], // QuickSync takes nv12 only
  h264_amf: ["-quality", "quality", "-rc", "cqp", "-qp_i", "20", "-qp_p", "22", "-pix_fmt", "yuv420p"],
  libx264: ["-preset", "medium", "-crf", "20", "-pix_fmt", "yuv420p"],
  // OpenH264 has no CRF; quality mode spends less than the target on easy video (SPEC-170 M5 notes)
  libopenh264: ["-rc_mode", "quality", "-b:v", "12M", "-maxrate", "16M", "-pix_fmt", "yuv420p"],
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
async function pickEncoder<E extends Encoder>(testEncode: TestEncode, order: readonly E[]): Promise<E | undefined> {
  for (const encoder of order) {
    if (await testEncode(encoder)) return encoder;
  }
  return undefined;
}

// R1: tested once per ffmpeg binary for the life of the process
const cache = new Map<string, Promise<Encoder | undefined>>();

function cached<E extends Encoder>(key: string, find: () => Promise<E | undefined>): Promise<E | undefined> {
  let found = cache.get(key) as Promise<E | undefined> | undefined;
  if (!found) {
    found = find();
    cache.set(key, found);
    found.catch(() => cache.delete(key)); // a cancelled check runs again next time
  }
  return found;
}

function chooseEncoder(ffmpeg: string, signal?: AbortSignal): Promise<Encoder | undefined> {
  return cached(`render:${ffmpeg}`, () => pickEncoder(ffmpegTestEncode(ffmpeg, signal), ENCODER_ORDER));
}

function chooseProxyEncoder(ffmpeg: string, signal?: AbortSignal): Promise<ProxyEncoder | undefined> {
  return cached(`proxy:${ffmpeg}`, () => pickEncoder(ffmpegTestEncode(ffmpeg, signal), PROXY_ENCODERS));
}

export { chooseEncoder, chooseProxyEncoder, ENCODER_ORDER, encoderArgs, ffmpegTestEncode, pickEncoder, PROXY_ENCODERS };
export type { Encoder, ProxyEncoder, TestEncode };
