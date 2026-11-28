import { describe, expect, it } from "vitest";
import { applyRankPicks, dedupe, finalize, loudnessBonus, loudnessStats, rubricTotal, scoreCandidate } from "./rank";
import type { Scored } from "./rank";

const SCORES = { hook: 5, standalone: 5, payoff: 5, emotion: 5, clarity: 5 };

function scored(start: number, end: number, total: number): Scored {
  return { startSegmentId: start, endSegmentId: end, start, end, title: `t${start}`, hook: "h", reason: "r", scores: SCORES, windowIndex: 0, total };
}

describe("scoring", () => {
  it("weights the rubric 30/25/20/15/10 on a 0..100 scale", () => {
    expect(rubricTotal({ hook: 10, standalone: 10, payoff: 10, emotion: 10, clarity: 10 })).toBeCloseTo(100);
    expect(rubricTotal({ hook: 10, standalone: 1, payoff: 1, emotion: 1, clarity: 1 })).toBeCloseTo(37);
    expect(rubricTotal({ hook: 1, standalone: 1, payoff: 1, emotion: 1, clarity: 10 })).toBeCloseTo(19);
  });

  it("adds up to ±5 points for clips louder or quieter than the video", () => {
    // 0.5 s windows: first 20 s at -30 dBFS, next 20 s at -10 dBFS
    const stats = loudnessStats([...Array<number>(40).fill(-30), ...Array<number>(40).fill(-10)], 0.5);
    expect(loudnessBonus(stats, 20, 40)).toBe(5); // one std above the mean
    expect(loudnessBonus(stats, 0, 20)).toBe(-5);
    expect(loudnessBonus(stats, 10, 30)).toBeCloseTo(0);
    expect(loudnessBonus(loudnessStats(Array<number>(10).fill(-20), 0.5), 0, 5)).toBe(0); // flat audio
  });

  it("clamps the total to 0..100", () => {
    const stats = loudnessStats([...Array<number>(40).fill(-30), ...Array<number>(40).fill(-10)], 0.5);
    const top = { ...scored(20, 40, 0), scores: { hook: 10, standalone: 10, payoff: 10, emotion: 10, clarity: 10 } };
    expect(scoreCandidate(top, stats).total).toBe(100);
    const bottom = { ...scored(0, 20, 0), scores: { hook: 1, standalone: 1, payoff: 1, emotion: 1, clarity: 1 } };
    expect(scoreCandidate(bottom, stats).total).toBe(5);
  });
});

describe("dedupe", () => {
  it("removes candidates overlapping by more than half the shorter one, keeping the higher total", () => {
    const kept = dedupe([scored(0, 30, 60), scored(10, 40, 70), scored(100, 130, 50)]);
    expect(kept.map((c) => [c.start, c.total])).toEqual([[10, 70], [100, 50]]);
  });

  it("keeps candidates overlapping by half or less", () => {
    expect(dedupe([scored(0, 30, 60), scored(15, 45, 70)])).toHaveLength(2); // 15 s of 30 s
    expect(dedupe([scored(0, 60, 60), scored(50, 70, 70)])).toHaveLength(2); // 10 s of the 20 s one
    expect(dedupe([scored(0, 60, 60), scored(30, 50, 70)])).toHaveLength(1); // inside the longer one
  });
});

describe("applyRankPicks", () => {
  const pool = Array.from({ length: 6 }, (_, i) => scored(i * 100, i * 100 + 30, 90 - i));

  it("follows the picks, then tops up by total", () => {
    expect(applyRankPicks(pool, [5, 2], 3)?.map((c) => c.start)).toEqual([500, 200, 0]);
    expect(applyRankPicks(pool, [4, 3, 1, 0], 3)?.map((c) => c.start)).toEqual([400, 300, 100]);
  });

  it("rejects empty, out-of-range or repeated picks", () => {
    expect(applyRankPicks(pool, [], 3)).toBeUndefined();
    expect(applyRankPicks(pool, [1, 6], 3)).toBeUndefined();
    expect(applyRankPicks(pool, [1, 1], 3)).toBeUndefined();
  });
});

describe("finalize", () => {
  it("numbers candidates c01… in order and drops scoring-only fields", () => {
    const out = finalize([scored(0, 30, 80), scored(100, 130, 70)]);
    expect(out.map((c) => c.id)).toEqual(["c01", "c02"]);
    expect(Object.keys(out[0] ?? {}).sort()).toEqual(
      ["end", "endSegmentId", "hook", "id", "reason", "scores", "start", "startSegmentId", "title", "total", "windowIndex"].sort(),
    );
  });
});
