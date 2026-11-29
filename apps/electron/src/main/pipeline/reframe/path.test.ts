import { describe, expect, it } from "vitest";
import type { FaceSample } from "../../media/faces";
import { centredCrop, MAX_SPEED, planReframe, simplify, xAt } from "./path";
import { buildTracks, rankTracks } from "./tracks";

const HD = { width: 1920, height: 1080 };
const FACE = { w: 0.08, h: 0.15, score: 0.9 };

// one face per sample at the given centres (normalized), 4 samples per second
function samples(centres: Array<number | undefined>, extra: (t: number) => FaceSample["faces"] = () => []): FaceSample[] {
  return centres.map((cx, index) => {
    const t = index / 4;
    const faces = cx === undefined ? [] : [{ x: cx - FACE.w / 2, y: 0.3, ...FACE }];
    return { t, faces: [...faces, ...extra(t)] };
  });
}

// mulberry32, so failures repeat
function random(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("tracks (R1, R2)", () => {
  it("links a moving face into one track and keeps a second face apart", () => {
    const list = samples([0.3, 0.31, 0.33, 0.36], () => [{ x: 0.75, y: 0.3, w: 0.06, h: 0.1, score: 0.8 }]);
    const tracks = rankTracks(buildTracks(list));
    expect(tracks).toHaveLength(2);
    expect(tracks.map((track) => track.points.length)).toEqual([4, 4]);
    expect(tracks[0]?.points[0]?.cx).toBeCloseTo(0.3); // tie on samples: the larger face wins
  });

  it("survives a gap of 1 s but not longer", () => {
    expect(buildTracks(samples([0.5, undefined, undefined, undefined, 0.5]))).toHaveLength(1);
    expect(buildTracks(samples([0.5, undefined, undefined, undefined, undefined, undefined, 0.5]))).toHaveLength(2);
  });
});

describe("planReframe layouts", () => {
  it("follows one face with a full-height 9:16 crop", () => {
    const plan = planReframe(samples(Array.from({ length: 40 }, () => 0.5)), { ...HD, durationSec: 10 });
    expect(plan.layout).toBe("fill");
    expect(plan.crops).toHaveLength(1);
    expect(plan.crops[0]).toMatchObject({ width: 606, height: 1080, y: 0 });
  });

  it("uses fit-blur when faces are in under 30% of samples", () => {
    const centres = Array.from({ length: 40 }, (_value, index) => (index < 10 ? 0.5 : undefined));
    expect(planReframe(samples(centres), { ...HD, durationSec: 10 })).toEqual({ layout: "fit-blur", crops: [] });
    expect(planReframe([], { ...HD, durationSec: 10 }).layout).toBe("fit-blur");
  });

  it("splits two people too far apart for one crop, left person on top (R8)", () => {
    const list = samples(Array.from({ length: 32 }, () => 0.2), () => [{ x: 0.76, y: 0.3, ...FACE }]);
    const plan = planReframe(list, { ...HD, durationSec: 8 });
    expect(plan.layout).toBe("split");
    expect(plan.crops.map((crop) => [crop.width, crop.height])).toEqual([[960, 852], [960, 852]]);
    expect(plan.crops[0]?.keyframes[0]?.x).toBe(0); // 0.2 × 1920 − 480 clamps to the left edge
    expect(plan.crops[1]?.keyframes[0]?.x).toBe(960);
    // face centre (y 0.375 → 405 px) at 40% of the crop height
    expect(plan.crops[0]?.y).toBe(Math.round(405 - 0.4 * 852));
  });

  it("keeps two close faces in one fill crop", () => {
    const list = samples(Array.from({ length: 32 }, () => 0.45), () => [{ x: 0.5, y: 0.3, ...FACE }]);
    expect(planReframe(list, { ...HD, durationSec: 8 }).layout).toBe("fill");
  });

  it("keeps a portrait source whole", () => {
    const plan = planReframe(samples([0.1, 0.9]), { width: 1080, height: 1920, durationSec: 1 });
    expect(plan).toEqual({ layout: "fill", crops: [{ width: 1080, height: 1920, y: 0, keyframes: [{ t: 0, x: 0 }] }] });
  });
});

describe("facecam layout (R11–R13)", () => {
  // a small, still face in the bottom-right corner: a webcam overlay over gameplay
  const cam = Array.from({ length: 32 }, (_value, index) => ({ t: index / 4, faces: [{ x: 0.84, y: 0.7, w: 0.06, h: 0.1, score: 0.9 }] }));

  it("puts the facecam on top and the gameplay below", () => {
    const plan = planReframe(cam, { ...HD, durationSec: 8 });
    expect(plan.layout).toBe("facecam");
    const [face, game] = plan.crops;
    expect(face?.width).toBe(390); // 3.4 × 0.06 × 1920 = 391.7, down to even
    expect(face?.height).toBe(230); // 390 / (1080 / 640) = 231.1, down to even
    expect(game).toEqual({ width: 910, height: 1080, y: 0, keyframes: [{ t: 0, x: 505 }] });
    // the face sits in the middle of the facecam crop
    expect((face?.keyframes[0]?.x ?? 0) + (face?.width ?? 0) / 2).toBeCloseTo(0.87 * 1920, -1);
  });

  it("ignores a big or moving face, and falls back to fill when facecam is forced without one", () => {
    expect(planReframe(samples(Array.from({ length: 32 }, () => 0.5)), { ...HD, durationSec: 8 }).layout).toBe("fill");
    const moving = cam.map((sample, index) => ({ ...sample, faces: [{ ...sample.faces[0]!, x: 0.7 + index * 0.005 }] }));
    expect(planReframe(moving, { ...HD, durationSec: 8 }).layout).not.toBe("facecam");
    expect(planReframe(samples(Array.from({ length: 32 }, () => 0.5)), { ...HD, durationSec: 8 }, "facecam").layout).toBe("fill");
  });
});

describe("gaming face reaction (SPEC-085)", () => {
  const source = { ...HD, durationSec: 8 };
  const corner = Array.from({ length: 32 }, (_value, index) => ({ t: index / 4, faces: [{ x: 0.84, y: 0.7, w: 0.06, h: 0.1, score: 0.9 }] }));
  const inside = (crop: { width: number; height: number; y: number; keyframes: { x: number }[] }) =>
    crop.width % 2 === 0 && crop.height % 2 === 0 && crop.y >= 0 && crop.y + crop.height <= 1080 && (crop.keyframes[0]?.x ?? -1) >= 0 && (crop.keyframes[0]?.x ?? 0) + crop.width <= 1920;

  it("gives [cam, game] crops with the panel's aspect for every placement (R5)", () => {
    for (const placement of ["top", "bottom", "top-left", "top-right", "bottom-left", "bottom-right"] as const) {
      const plan = planReframe(corner, source, undefined, { placement });
      expect(plan.layout).toBe("facecam");
      expect(plan.placement).toBe(placement);
      const [cam, game] = plan.crops;
      if (!cam || !game) throw new Error("missing crops");
      expect(inside(cam) && inside(game)).toBe(true);
      const corners = placement.includes("-");
      expect(cam.width / cam.height).toBeCloseTo(corners ? 4 / 3 : 1080 / 640, 1);
      expect(game.width / game.height).toBeCloseTo(corners ? 9 / 16 : 1080 / 1280, 1);
    }
  });

  it("matches SPEC-080's facecam crops for top", () => {
    const auto = planReframe(corner, source);
    const top = planReframe(corner, source, undefined, { placement: "top" });
    expect(top.crops).toEqual(auto.crops);
    expect(auto.placement).toBeUndefined(); // a project without the setting is unchanged
  });

  it("gives gameplay only for none (R4)", () => {
    expect(planReframe(corner, source, undefined, { placement: "none" })).toEqual({ layout: "gameplay", crops: [centredCrop(HD)] });
  });

  it("uses the marked box without detection (R3, R5)", () => {
    const box = { x: 0.05, y: 0.05, w: 0.2, h: 0.25 }; // 384×270 px
    const plan = planReframe([], source, undefined, { placement: "top-right", box });
    expect(plan.layout).toBe("facecam");
    const cam = plan.crops[0];
    expect(cam).toEqual({ width: 360, height: 270, y: 54, keyframes: [{ t: 0, x: 108 }] });
  });

  it("finds a still face away from the corners only when told it's a game stream (R3)", () => {
    const middle = corner.map((sample) => ({ ...sample, faces: [{ x: 0.45, y: 0.4, w: 0.1, h: 0.15, score: 0.9 }] }));
    expect(planReframe(middle, source).layout).toBe("fill");
    expect(planReframe(middle, source, undefined, { placement: "bottom" }).layout).toBe("facecam");
  });

  it("falls back to gameplay and flags it when no webcam is found (R3)", () => {
    expect(planReframe([], source, undefined, { placement: "top" })).toMatchObject({ layout: "gameplay", noCam: true });
  });

  it("lets Follow face, Two people and Whole frame win over the placement (R2)", () => {
    expect(planReframe(corner, source, "fill", { placement: "top" }).layout).toBe("fill");
    expect(planReframe(corner, source, "fit-blur", { placement: "top" }).layout).toBe("fit-blur");
  });
});

describe("crop path (R3–R7)", () => {
  it("does not move while the face wobbles inside the dead zone", () => {
    // ±15% of a 606 px crop = ±91 px = ±0.047 of the frame
    const centres = Array.from({ length: 80 }, (_value, index) => 0.5 + 0.045 * Math.sin(index / 3));
    const crop = planReframe(samples(centres), { ...HD, durationSec: 20 }).crops[0];
    const xs = new Set(crop?.keyframes.map((key) => key.x));
    expect(xs.size).toBe(1);
  });

  it("follows a face that walks across the frame and ends centred on it", () => {
    // 0.3 → 0.7 over 5 s, then stays: one person, one track
    const centres = Array.from({ length: 80 }, (_value, index) => 0.3 + 0.4 * Math.min(1, index / 20));
    const crop = planReframe(samples(centres), { ...HD, durationSec: 20 }).crops[0];
    if (!crop) throw new Error("no crop");
    expect(crop.keyframes.some((key) => key.cut)).toBe(false);
    expect(xAt(crop.keyframes, 0) + crop.width / 2).toBeCloseTo(0.3 * 1920, -1);
    expect(xAt(crop.keyframes, 20) + crop.width / 2).toBeCloseTo(0.7 * 1920, -1.5);
  });

  it("cuts to the other person when the shot changes (R2b, R4b)", () => {
    // person A at 0.3 for 5 s, then a cut to person B at 0.75 for 15 s
    const centres = Array.from({ length: 80 }, (_value, index) => (index < 20 ? 0.3 : 0.75));
    const crop = planReframe(samples(centres), { ...HD, durationSec: 20 }).crops[0];
    if (!crop) throw new Error("no crop");
    const centreAt = (t: number) => xAt(crop.keyframes, t) + crop.width / 2;
    expect(centreAt(2)).toBeCloseTo(0.3 * 1920, -1); // the subject is B, but A is who's on screen
    expect(crop.keyframes.filter((key) => key.cut).map((key) => key.t)).toEqual([5]);
    expect(centreAt(4.9)).toBeCloseTo(0.3 * 1920, -1);
    expect(centreAt(5)).toBeCloseTo(0.75 * 1920, -1);
  });

  it("glides to the subject's usual place after 2 s without a face (R5)", () => {
    const centres = [...Array.from({ length: 40 }, () => 0.5), ...Array.from({ length: 4 }, () => 0.9), ...Array.from({ length: 36 }, () => undefined)];
    const crop = planReframe(samples(centres), { ...HD, durationSec: 20 }).crops[0];
    if (!crop) throw new Error("no crop");
    expect(xAt(crop.keyframes, 20) + crop.width / 2).toBeCloseTo(0.5 * 1920, -1.5);
  });

  it("property: inside the frame and never faster than the pan speed limit (200 random paths)", () => {
    for (let run = 0; run < 200; run += 1) {
      const next = random(run + 1);
      const duration = 10 + next() * 50;
      const count = Math.floor(duration * 4);
      let cx = next();
      const centres = Array.from({ length: count }, () => {
        if (next() < 0.05) cx = next(); // a jump: cut to another place
        cx = Math.min(1, Math.max(0, cx + (next() - 0.5) * 0.08));
        return next() < 0.1 ? undefined : cx;
      });
      const source = next() < 0.5 ? { ...HD, durationSec: duration } : { width: 1280, height: 720, durationSec: duration };
      const plan = planReframe(samples(centres), source);
      for (const crop of plan.crops) {
        const cuts = crop.keyframes.filter((key) => key.cut).map((key) => key.t);
        let previous: number | undefined;
        for (let frame = 0; frame <= duration * 30; frame += 1) {
          const t = frame / 30;
          const x = xAt(crop.keyframes, t);
          expect(x).toBeGreaterThanOrEqual(0);
          expect(x + crop.width).toBeLessThanOrEqual(source.width);
          // a jump is allowed only at a marked cut (R4b)
          const atCut = cuts.some((cut) => cut > t - 1 / 30 && cut <= t + 1e-9);
          if (previous !== undefined && !atCut) expect(Math.abs(x - previous)).toBeLessThanOrEqual((MAX_SPEED * crop.width) / 30 + 1.5);
          previous = x;
        }
        expect(crop.width % 2).toBe(0);
        expect(crop.height % 2).toBe(0);
      }
    }
  });
});

describe("simplify and xAt", () => {
  it("keeps corners and drops points on a straight line", () => {
    const line = [0, 1, 2, 3, 4].map((t) => ({ t, x: t * 10 }));
    expect(simplify(line)).toEqual([{ t: 0, x: 0 }, { t: 4, x: 40 }]);
    const corner = [{ t: 0, x: 0 }, { t: 1, x: 10 }, { t: 2, x: 20 }, { t: 3, x: 20 }, { t: 4, x: 20 }];
    expect(simplify(corner)).toEqual([{ t: 0, x: 0 }, { t: 2, x: 20 }, { t: 4, x: 20 }]);
  });

  it("interpolates between keyframes and holds at the ends", () => {
    const keys = [{ t: 1, x: 100 }, { t: 3, x: 300 }];
    expect([xAt(keys, 0), xAt(keys, 2), xAt(keys, 5)]).toEqual([100, 200, 300]);
  });

  it("centres a static crop", () => {
    expect(centredCrop(HD)).toEqual({ width: 606, height: 1080, y: 0, keyframes: [{ t: 0, x: 657 }] });
  });
});
