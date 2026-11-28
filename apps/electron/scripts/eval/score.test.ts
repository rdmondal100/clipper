import { describe, expect, it } from "vitest";
import { editDistance, errorRate, normalizeForScoring, parseReference, wordsInRange } from "./score";

const ZWNJ = "‌";

describe("normalizeForScoring", () => {
  it("lowercases Latin and strips punctuation (en)", () => {
    expect(normalizeForScoring("Hello,  World! It's   \"fine\".", "en")).toBe("hello world its fine");
  });

  it("strips danda and double danda but keeps Bangla letters (bn)", () => {
    expect(normalizeForScoring("আমি ভাত খাই। তুমি? ॥", "bn")).toBe("আমি ভাত খাই তুমি");
  });

  it("strips danda in Hindi and normalizes to NFC (hi)", () => {
    // क + nukta written decomposed; NFC keeps it composed the same way on both sides
    const decomposed = "क़";
    expect(normalizeForScoring(`${decomposed}ल आना।`, "hi")).toBe(`${decomposed}ल आना`.normalize("NFC"));
  });

  it("keeps ZWNJ, which changes how Bangla renders", () => {
    expect(normalizeForScoring(`র${ZWNJ}্যাব।`, "bn")).toBe(`র${ZWNJ}্যাব`);
  });
});

describe("editDistance", () => {
  it("counts substitutions, insertions and deletions", () => {
    expect(editDistance(["a", "b", "c"], ["a", "x", "c", "d"])).toBe(2);
    expect(editDistance([], ["a"])).toBe(1);
    expect(editDistance(["a"], [])).toBe(1);
    expect(editDistance(["a", "b"], ["a", "b"])).toBe(0);
  });
});

describe("errorRate", () => {
  it("scores English per word (WER)", () => {
    const result = errorRate("The cat sat on the mat.", "the cat sat on a mat", "en");
    expect(result).toMatchObject({ metric: "wer", errors: 1, total: 6 });
    expect(result.rate).toBeCloseTo(1 / 6);
  });

  it("scores Bangla per character and ignores spacing (CER)", () => {
    // the same words, split differently: no error
    expect(errorRate("আমার নাম রিদয়।", "আমারনাম রিদয়", "bn")).toMatchObject({ metric: "cer", errors: 0 });
    const wrong = errorRate("আমি ভাত খাই", "আমি ভাত খায়", "bn");
    expect(wrong.metric).toBe("cer");
    expect(wrong.errors).toBe(2); // ই → য় (য + nukta is two code points after NFC)
    expect(wrong.total).toBe([..."আমিভাতখাই"].length);
  });

  it("scores Hindi per character (CER)", () => {
    const result = errorRate("मैं घर जा रहा हूँ।", "मैं घर जा रही हूँ", "hi");
    expect(result).toMatchObject({ metric: "cer", errors: 1 });
  });

  it("is 1 for an empty hypothesis and 0 for an empty reference", () => {
    expect(errorRate("one two", "", "en").rate).toBe(1);
    expect(errorRate("", "", "en").rate).toBe(0);
  });
});

describe("parseReference", () => {
  it("defaults to the first two minutes", () => {
    expect(parseReference("hello there\nsecond line")).toEqual({ start: 0, end: 120, text: "hello there\nsecond line" });
  });

  it("reads a range header in m:ss or seconds", () => {
    expect(parseReference("# range 0:30-2:30\nআমি ভাত খাই")).toEqual({ start: 30, end: 150, text: "আমি ভাত খাই" });
    expect(parseReference("﻿# range 15-75.5\r\nमैं")).toEqual({ start: 15, end: 75.5, text: "मैं" });
  });

  it("rejects a range that ends before it starts", () => {
    expect(() => parseReference("# range 2:00-1:00\nx")).toThrow(/range/);
  });
});

describe("wordsInRange", () => {
  it("keeps the words whose midpoint is inside the range", () => {
    const words = [
      { w: "a", s: 9, e: 10.5 }, // midpoint 9.75: out
      { w: "b", s: 9.5, e: 10.7 }, // midpoint 10.1: in
      { w: "c", s: 19, e: 20.5 }, // midpoint 19.75: in
      { w: "d", s: 20, e: 21 }, // midpoint 20.5: out
    ];
    expect(wordsInRange(words, { start: 10, end: 20 })).toBe("b c");
  });
});
