import { describe, expect, it } from "vitest";
import { ENCODER_ORDER, encoderArgs, pickEncoder } from "./encoders";
import type { Encoder } from "./encoders";

describe("pickEncoder (R1)", () => {
  it("falls back to the third encoder when the first two fail their test encode", async () => {
    const tried: Encoder[] = [];
    const encoder = await pickEncoder(async (candidate) => {
      tried.push(candidate);
      return candidate === "h264_amf" || candidate === "libx264";
    });
    expect(encoder).toBe("h264_amf");
    expect(tried).toEqual(["h264_nvenc", "h264_qsv", "h264_amf"]);
  });

  it("takes the first that works and stops trying", async () => {
    const tried: Encoder[] = [];
    expect(await pickEncoder(async (candidate) => (tried.push(candidate), true))).toBe("h264_nvenc");
    expect(tried).toEqual(["h264_nvenc"]);
  });

  it("returns undefined when nothing encodes", async () => {
    expect(await pickEncoder(async () => false)).toBeUndefined();
  });
});

describe("encoderArgs", () => {
  it.each(ENCODER_ORDER)("sets H.264 High for %s", (encoder) => {
    const args = encoderArgs(encoder);
    expect(args.slice(0, 4)).toEqual(["-c:v", encoder, "-profile:v", "high"]);
    expect(args).toContain("-pix_fmt");
  });
});
