import { describe, expect, it } from "vitest";
import { ingestArgs, proxyFrameRate } from "./args";

const BASE = {
  source: "D:\\ভিডিও\\आलोचना.mp4",
  audioOut: "P:\\media\\audio_16k.wav.tmp",
  proxyOut: "P:\\media\\proxy_480p.mp4.tmp",
  videoStream: 0,
  audioStream: 1,
  frameRate: "30000/1001",
  audioChannels: 2,
};

describe("ingestArgs", () => {
  // a snapshot on purpose: any change to these flags changes every project's media (bump the stage version)
  it("decodes once into the WAV and the proxy (R3)", () => {
    expect(ingestArgs(BASE)).toEqual([
      "-i", BASE.source,
      "-map", "0:1", "-af", "aresample=async=1:first_pts=0", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le",
      "-f", "wav", BASE.audioOut,
      "-map", "0:0", "-map", "0:1", "-vf", "fps=30000/1001,scale=-2:480", "-pix_fmt", "yuv420p",
      "-c:v", "libx264", "-preset", "veryfast", "-crf", "28", "-g", "29",
      "-af", "aresample=async=1:first_pts=0", "-c:a", "aac", "-b:a", "96k", "-movflags", "+faststart", "-f", "mp4", BASE.proxyOut,
    ]);
  });

  it("maps the streams probe chose and downmixes surround sound in the proxy", () => {
    const args = ingestArgs({ ...BASE, videoStream: 2, audioStream: 4, audioChannels: 6 });
    expect(args.join(" ")).toContain("-map 0:4 -af");
    expect(args.join(" ")).toContain("-map 0:2 -map 0:4 -vf");
    expect(args.join(" ")).toContain("-b:a 96k -ac 2 -movflags");
  });

  it("encodes the proxy with OpenH264 when the build has no libx264 (ADR-0006)", () => {
    const args = ingestArgs({ ...BASE, proxyEncoder: "libopenh264" }).join(" ");
    expect(args).toContain("-c:v libopenh264 -rc_mode quality -b:v 1500k -maxrate 2M -g 29");
    expect(args).not.toContain("libx264");
  });
});

describe("proxyFrameRate", () => {
  it("keeps the source rate up to 30 fps with a keyframe at least every second", () => {
    expect(proxyFrameRate("25/1")).toEqual({ rate: "25/1", gop: 25 });
    expect(proxyFrameRate("24000/1001")).toEqual({ rate: "24000/1001", gop: 23 });
    expect(proxyFrameRate("60000/1001")).toEqual({ rate: "30", gop: 30 });
    expect(proxyFrameRate("1/2")).toEqual({ rate: "1/2", gop: 1 });
  });
});
