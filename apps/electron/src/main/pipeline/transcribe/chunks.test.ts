import { describe, expect, it } from "vitest";
import { chunkLabel, planChunks, splitPoint } from "./chunks";

// a synthetic loudness curve: speech at -20 dBFS everywhere, with quieter dips where asked
function curve(durationSec: number, dips: Record<number, number> = {}) {
  const dbfs = Array.from({ length: Math.ceil(durationSec / 0.5) }, () => -20);
  for (const [second, level] of Object.entries(dips)) dbfs[Math.floor(Number(second) / 0.5)] = level;
  return dbfs;
}

describe("planChunks (R3)", () => {
  it("keeps audio of 10 minutes or less in one chunk", () => {
    expect(planChunks(90, curve(90))).toEqual([{ index: 1, start: 0, end: 90 }]);
    expect(planChunks(600, curve(600))).toEqual([{ index: 1, start: 0, end: 600 }]);
  });

  it("cuts in the quietest window 9 to 10 minutes after the previous cut", () => {
    // dips at 9:30 and, after that cut, 19:05 (9:35 later); a deeper dip at 11:00 is too late for chunk 1
    const dbfs = curve(1500, { 570: -45, 660: -80, 1145: -60, 1150: -55 });
    const chunks = planChunks(1500, dbfs);
    expect(chunks).toEqual([
      { index: 1, start: 0, end: 570.25 },
      { index: 2, start: 570.25, end: 1145.25 },
      { index: 3, start: 1145.25, end: 1500 },
    ]);
    for (const chunk of chunks) expect(chunk.end - chunk.start).toBeLessThanOrEqual(600);
  });

  it("ignores dips before the 9-minute mark", () => {
    const chunks = planChunks(700, curve(700, { 300: -90, 539: -90, 545: -40 }));
    expect(chunks[0]).toEqual({ index: 1, start: 0, end: 545.25 });
  });

  it("cuts right at the 10-minute limit when everything is equally loud", () => {
    expect(planChunks(1300, curve(1300)).map((chunk) => chunk.end)).toEqual([599.75, 1199.75, 1300]); // window middles: the second chunk is exactly 600 s
  });

  it("prefers the silent window nearest the limit when several are equally quiet", () => {
    const dbfs = curve(900, { 550: -100, 580: -100, 590: -100 });
    expect(planChunks(900, dbfs)[0]?.end).toBe(590.25);
  });

  it("covers the whole duration without gaps", () => {
    const chunks = planChunks(6 * 3600, curve(6 * 3600, { 1000: -70 }));
    expect(chunks[0]?.start).toBe(0);
    expect(chunks.at(-1)?.end).toBe(6 * 3600);
    chunks.slice(1).forEach((chunk, index) => expect(chunk.start).toBe(chunks[index]?.end));
    expect(chunks.map((chunk) => chunk.index)).toEqual(chunks.map((_chunk, index) => index + 1));
  });
});

describe("splitPoint", () => {
  it("cuts a piece in its quietest window within 30 s of the middle", () => {
    const dbfs = curve(600, { 280: -60, 200: -100 });
    expect(splitPoint(dbfs, 0, 600)).toBe(280.25);
  });

  it("stays inside the piece", () => {
    const cut = splitPoint(curve(700), 600, 661);
    expect(cut).toBeGreaterThan(600);
    expect(cut).toBeLessThan(661);
  });
});

describe("chunkLabel", () => {
  it("names chunks from 01", () => {
    expect([1, 9, 10, 123].map(chunkLabel)).toEqual(["01", "09", "10", "123"]);
  });
});
