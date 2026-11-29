import type { Preset, Reframe } from "@shared/schemas";
import { describe, expect, it } from "vitest";
import { centerCrop, filterPath, layoutFilter, renderArgs, thumbnailArgs } from "./ffmpegArgs";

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

describe("layoutFilter, gaming placements (SPEC-085 R8)", () => {
  const crops = [
    { width: 390, height: 230, y: 600, keyframes: [{ t: 0, x: 1500 }] },
    { width: 910, height: 1080, y: 0, keyframes: [{ t: 0, x: 505 }] },
  ];
  const input = (reframe: Reframe) =>
    ({ preset: PRESET, width: 1920, height: 1080, reframe }) as Parameters<typeof layoutFilter>[0];
  const facecam = (placement?: Reframe["placement"]): Reframe => ({ schemaVersion: 1, layout: "facecam", ...(placement ? { placement } : {}), sourceWidth: 1920, sourceHeight: 1080, crops });

  it("stacks the cam on top (SPEC-080 files too) or at the bottom", () => {
    const top = "split=2[cam][game];[cam]crop=390:230:1500:600,scale=1080:640:flags=lanczos[c];[game]crop=910:1080:505:0,scale=1080:1280:flags=lanczos[g];[c][g]vstack";
    expect(layoutFilter(input(facecam()))).toBe(top);
    expect(layoutFilter(input(facecam("top")))).toBe(top);
    expect(layoutFilter(input(facecam("bottom")))).toBe(top.replace("[c][g]vstack", "[g][c]vstack"));
  });

  it("overlays a white-bordered bubble in a corner", () => {
    expect(layoutFilter(input(facecam("bottom-right")))).toBe(
      "split=2[cam][game];[cam]crop=390:230:1500:600,scale=392:292:flags=lanczos,pad=400:300:4:4:white[c];[game]crop=910:1080:505:0,scale=1080:1920:flags=lanczos[g];[g][c]overlay=640:1200",
    );
    expect(layoutFilter(input(facecam("top-left")))).toMatch(/overlay=40:180$/);
  });

  it("crops gameplay only", () => {
    const reframe: Reframe = { schemaVersion: 1, layout: "gameplay", sourceWidth: 1920, sourceHeight: 1080, crops: [{ width: 606, height: 1080, y: 0, keyframes: [{ t: 0, x: 657 }] }] };
    expect(layoutFilter(input(reframe))).toBe("crop=606:1080:657:0,scale=1080:1920:flags=lanczos");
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
