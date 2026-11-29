import { describe, expect, it } from "vitest";
import { captionAnchor, FACECAM_PLACEMENTS, facecamPanels } from "./facecam";

const OUT = { width: 1080, height: 1920, safeBottom: 420 };

describe("facecamPanels (SPEC-085 R6)", () => {
  it("stacks the cam on top or at the bottom", () => {
    expect(facecamPanels("top", OUT)).toEqual({ cam: { x: 0, y: 0, width: 1080, height: 640 }, game: { x: 0, y: 640, width: 1080, height: 1280 } });
    expect(facecamPanels("bottom", OUT)).toEqual({ cam: { x: 0, y: 1280, width: 1080, height: 640 }, game: { x: 0, y: 0, width: 1080, height: 1280 } });
  });

  it("puts a 400×300 bubble in each corner over full-frame gameplay", () => {
    expect(facecamPanels("top-left", OUT).cam).toEqual({ x: 40, y: 180, width: 400, height: 300 });
    expect(facecamPanels("top-right", OUT).cam).toEqual({ x: 640, y: 180, width: 400, height: 300 });
    expect(facecamPanels("bottom-left", OUT).cam).toEqual({ x: 40, y: 1200, width: 400, height: 300 });
    expect(facecamPanels("bottom-right", OUT).cam).toEqual({ x: 640, y: 1200, width: 400, height: 300 });
    expect(facecamPanels("top-left", OUT).game).toEqual({ x: 0, y: 0, width: 1080, height: 1920 });
  });

  it("keeps every panel inside the frame", () => {
    for (const placement of FACECAM_PLACEMENTS) {
      for (const rect of Object.values(facecamPanels(placement, OUT))) {
        expect(rect.x).toBeGreaterThanOrEqual(0);
        expect(rect.y).toBeGreaterThanOrEqual(0);
        expect(rect.x + rect.width).toBeLessThanOrEqual(1080);
        expect(rect.y + rect.height).toBeLessThanOrEqual(1920);
      }
    }
  });
});

describe("captionAnchor (SPEC-085 R7)", () => {
  it("places captions clear of the cam for every placement", () => {
    expect(captionAnchor("facecam", "top", OUT)).toEqual({ position: "top", y: 680 });
    expect(captionAnchor("facecam", undefined, OUT)).toEqual({ position: "top", y: 680 }); // SPEC-080 files
    expect(captionAnchor("facecam", "bottom", OUT)).toEqual({ position: "bottom", marginV: 680 });
    expect(captionAnchor("facecam", "bottom-left", OUT)).toEqual({ position: "bottom", marginV: 760 });
    expect(captionAnchor("facecam", "top-right", OUT)).toEqual({ position: "bottom", marginV: 420 });
    expect(captionAnchor("gameplay", undefined, OUT)).toEqual({ position: "bottom", marginV: 420 });
    expect(captionAnchor("split", undefined, OUT)).toEqual({ position: "seam" });
    expect(captionAnchor("fill", undefined, OUT)).toEqual({ position: "bottom", marginV: 420 });
  });
});
