import type { Preset } from "@shared/schemas";
import { describe, expect, it } from "vitest";
import { centerCrop, filterPath, renderArgs, thumbnailArgs } from "./ffmpegArgs";

const PRESET: Preset = {
  id: "youtube-shorts",
  label: "YouTube Shorts",
  width: 1080,
  height: 1920,
  maxFps: 60,
  minDurationSec: 5,
  maxDurationSec: 180,
  loudnessLUFS: -14,
  captionSafe: { top: 200, bottom: 420, side: 60 },
};

describe("centerCrop (R3)", () => {
  it("takes the largest centred 9:16 window, with even sizes", () => {
    expect(centerCrop(1920, 1080)).toBe("crop=606:1080");
    expect(centerCrop(1080, 1920)).toBe("crop=1080:1920");
    expect(centerCrop(1080, 1080)).toBe("crop=606:1080");
    expect(centerCrop(720, 1600)).toBe("crop=720:1280");
  });
});

describe("filterPath", () => {
  it("escapes a Windows path for a filter option, then for the filtergraph", () => {
    expect(filterPath(String.raw`C:\Users\Riday\clip.ass`)).toBe(String.raw`C\\:/Users/Riday/clip.ass`);
    expect(filterPath(String.raw`E:\it's [new], ok; ভিডিও\c01.ass`)).toBe(String.raw`E\\:/it\\\'s \[new\]\, ok\; ভিডিও/c01.ass`);
  });
});

describe("renderArgs snapshot (one clip per language)", () => {
  const sources = {
    bn: String.raw`D:\ভিডিও\আলোচনা.mp4`,
    en: String.raw`D:\Videos\Podcast 12.mov`,
    hi: String.raw`D:\वीडियो\चर्चा.mkv`,
  } as const;

  it.each(["bn", "en", "hi"] as const)("%s", (lang) => {
    const args = renderArgs({
      source: sources[lang],
      start: 12.345,
      end: 47.8,
      videoStream: 0,
      audioStream: 1,
      width: 1920,
      height: 1080,
      fps: lang === "hi" ? 59.94 : 29.97,
      assPath: String.raw`E:\Clipper Projects\20261128-201500-abc123\stages\captions\c01.ass`,
      fontsDir: String.raw`C:\Program Files\Clipper\resources\fonts`,
      preset: { ...PRESET, maxFps: lang === "hi" ? 30 : 60 },
      encoder: lang === "bn" ? "h264_qsv" : "libx264",
      out: String.raw`E:\Clipper Projects\20261128-201500-abc123\exports\c01_youtube-shorts.mp4.tmp`,
    });
    expect(args).toMatchSnapshot();
  });
});

describe("thumbnailArgs", () => {
  it("grabs one frame 0.5 s in", () => {
    expect(thumbnailArgs("in.mp4", "out.jpg.tmp")).toEqual(["-ss", "0.5", "-i", "in.mp4", "-frames:v", "1", "-q:v", "3", "-f", "image2", "out.jpg.tmp"]);
  });
});
