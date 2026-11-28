import type { LanguageCode } from "@shared/languages";
import type { Segment } from "@shared/schemas";
import { describe, expect, it } from "vitest";
import { buildWindows, estimateTokens, OVERLAP_SEC, segmentLine, windowBudget } from "./windows";

// one sentence per language, same meaning, so only the script and charsPerToken differ
const SENTENCE: Record<LanguageCode, string> = {
  bn: "আজকের আলোচনায় আমরা টাকা জমানোর একটা সহজ নিয়ম নিয়ে কথা বলব।",
  en: "Today we are going to talk about one simple rule for saving money.",
  hi: "आज की चर्चा में हम पैसे बचाने के एक आसान नियम के बारे में बात करेंगे।",
};

// 30 minutes of 6-second segments
function transcript(lang: LanguageCode, minutes = 30): Segment[] {
  const count = (minutes * 60) / 6;
  return Array.from({ length: count }, (_, id) => ({ id, start: id * 6, end: id * 6 + 5.8, text: SENTENCE[lang], firstWord: id * 10, lastWord: id * 10 + 9 }));
}

function tokensOf(segments: Segment[], lang: LanguageCode) {
  return segments.reduce((sum, segment) => sum + estimateTokens(segmentLine(segment), lang) + 1, 0);
}

describe("buildWindows", () => {
  const budget = windowBudget(8192, 1500);

  it("caps the budget at 6000 tokens and subtracts the prompt", () => {
    expect(windowBudget(8192, 1500)).toBe(4096 - 1500);
    expect(windowBudget(200_000, 1500)).toBe(4500);
    expect(windowBudget(1000, 1500)).toBe(300); // floor, so a tiny context still makes progress
  });

  it("makes more windows for Bangla than English from the same transcript", () => {
    const bn = buildWindows(transcript("bn"), "bn", budget);
    const en = buildWindows(transcript("en"), "en", budget);
    const hi = buildWindows(transcript("hi"), "hi", budget);
    expect(bn.length).toBeGreaterThan(en.length);
    expect(hi.length).toBeGreaterThan(en.length);
    expect(en.length).toBeGreaterThan(1);
  });

  it.each(["bn", "en", "hi"] as const)("keeps every %s window within its budget and covers every segment", (lang) => {
    const segments = transcript(lang);
    const windows = buildWindows(segments, lang, budget);
    for (const window of windows) {
      expect(window.estimatedTokens).toBeLessThanOrEqual(budget);
      expect(window.estimatedTokens).toBe(tokensOf(window.segments, lang));
    }
    const covered = new Set(windows.flatMap((window) => window.segments.map((segment) => segment.id)));
    expect(covered.size).toBe(segments.length);
    expect(windows.map((window) => window.index)).toEqual(windows.map((_, index) => index));
  });

  it.each(["bn", "en", "hi"] as const)("overlaps consecutive %s windows by about 60 s", (lang) => {
    const windows = buildWindows(transcript(lang), lang, budget);
    for (let i = 1; i < windows.length; i += 1) {
      const previous = windows[i - 1]?.segments ?? [];
      const current = windows[i]?.segments ?? [];
      const previousEnd = previous.at(-1)?.end ?? 0;
      const currentStart = current[0]?.start ?? 0;
      const overlap = previousEnd - currentStart;
      expect(overlap).toBeGreaterThan(OVERLAP_SEC - 6);
      expect(overlap).toBeLessThanOrEqual(OVERLAP_SEC);
      expect(current[0]?.id).toBeGreaterThan(previous[0]?.id ?? -1);
    }
  });

  it("puts a single over-budget segment in a window of its own and still advances", () => {
    const segments = transcript("en", 2);
    const windows = buildWindows(segments, "en", 5);
    expect(windows).toHaveLength(segments.length);
    expect(windows.every((window) => window.segments.length === 1)).toBe(true);
  });

  it("returns no windows for no segments", () => {
    expect(buildWindows([], "bn", budget)).toEqual([]);
  });

  it("writes each segment as [id] (duration) text", () => {
    expect(segmentLine({ id: 142, start: 10, end: 16.1, text: "নমস্কার।", firstWord: 0, lastWord: 0 })).toBe("[142] (6.1s) নমস্কার।");
  });
});
