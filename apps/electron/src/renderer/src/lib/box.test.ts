import { FacecamBoxSchema } from "@shared/schemas";
import { describe, expect, it } from "vitest";
import { boxFromPoints, isBigEnough, moveBox, resizeBox, toUnit } from "./box";

const RECT = { left: 100, top: 50, width: 960, height: 540 };

describe("webcam box (SPEC-085)", () => {
  it("normalizes pointer positions and clamps them to the picture", () => {
    expect(toUnit(580, 320, RECT)).toEqual({ x: 0.5, y: 0.5 });
    expect(toUnit(0, 2000, RECT)).toEqual({ x: 0, y: 1 });
  });

  it("builds the same box whichever way the user drags", () => {
    const box = { x: 0.2, y: 0.3, w: 0.4, h: 0.2 };
    for (const drawn of [boxFromPoints({ x: 0.2, y: 0.3 }, { x: 0.6, y: 0.5 }), boxFromPoints({ x: 0.6, y: 0.5 }, { x: 0.2, y: 0.3 })]) {
      for (const key of ["x", "y", "w", "h"] as const) expect(drawn[key]).toBeCloseTo(box[key], 9);
    }
  });

  it("keeps a moved or resized box inside the picture, so the schema accepts it", () => {
    const box = { x: 0.7, y: 0.7, w: 0.25, h: 0.25 };
    const moved = moveBox(box, 0.5, -0.9);
    expect(moved).toEqual({ x: 0.75, y: 0, w: 0.25, h: 0.25 });
    const resized = resizeBox(box, { x: 1.4, y: 1.2 });
    expect(resized.x + resized.w).toBeCloseTo(1, 9);
    for (const candidate of [moved, resized]) expect(FacecamBoxSchema.safeParse(candidate).success).toBe(true);
  });

  it("refuses a box too small to be a webcam", () => {
    expect(isBigEnough({ x: 0.5, y: 0.5, w: 0.01, h: 0.3 })).toBe(false);
    expect(isBigEnough({ x: 0.5, y: 0.5, w: 0.1, h: 0.1 })).toBe(true);
  });
});
