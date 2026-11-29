import { describe, expect, it } from "vitest";
import { ENCODER_ORDER, encoderArgs, pickEncoder, PROXY_ENCODERS } from "./encoders";
import type { Encoder } from "./encoders";

describe("pickEncoder (R1)", () => {
  it("falls back to the third encoder when the first two fail their test encode", async () => {
    const tried: Encoder[] = [];
    const encoder = await pickEncoder(async (candidate) => {
      tried.push(candidate);
      return candidate === "h264_amf" || candidate === "libx264";
    }, ENCODER_ORDER);
    expect(encoder).toBe("h264_amf");
    expect(tried).toEqual(["h264_nvenc", "h264_qsv", "h264_amf"]);
  });

  it("takes the first that works and stops trying", async () => {
    const tried: Encoder[] = [];
    expect(await pickEncoder(async (candidate) => (tried.push(candidate), true), ENCODER_ORDER)).toBe("h264_nvenc");
    expect(tried).toEqual(["h264_nvenc"]);
  });

  it("returns undefined when nothing encodes", async () => {
    expect(await pickEncoder(async () => false, ENCODER_ORDER)).toBeUndefined();
  });

  // ADR-0006: the shipped LGPL ffmpeg has no libx264, only OpenH264 in software
  it("falls back to OpenH264 when no GPU encoder or libx264 works", async () => {
    expect(await pickEncoder(async (candidate) => candidate === "libopenh264", ENCODER_ORDER)).toBe("libopenh264");
    expect(await pickEncoder(async (candidate) => candidate === "libopenh264", PROXY_ENCODERS)).toBe("libopenh264");
  });

  it("prefers libx264 for the proxy when the build has it", async () => {
    expect(await pickEncoder(async () => true, PROXY_ENCODERS)).toBe("libx264");
  });
});

describe("encoderArgs", () => {
  it.each(ENCODER_ORDER)("sets H.264 High for %s", (encoder) => {
    const args = encoderArgs(encoder);
    expect(args.slice(0, 4)).toEqual(["-c:v", encoder, "-profile:v", "high"]);
    expect(args).toContain("-pix_fmt");
  });

  it("gives OpenH264 a bitrate, since it has no CRF", () => {
    expect(encoderArgs("libopenh264").join(" ")).toContain("-rc_mode quality -b:v 12M -maxrate 16M");
  });
});
