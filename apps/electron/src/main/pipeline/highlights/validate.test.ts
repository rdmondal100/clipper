import { countGraphemes } from "@shared/languages";
import type { LanguageCode } from "@shared/languages";
import type { LlmCandidate, Segment } from "@shared/schemas";
import { describe, expect, it } from "vitest";
import { lacksNativeScript, MAX_HOOK_GRAPHEMES, MAX_TITLE_GRAPHEMES, validateCandidates } from "./validate";

function graphemes(text: string, lang: LanguageCode) {
  return Array.from(new Intl.Segmenter(lang, { granularity: "grapheme" }).segment(text), (part) => part.segment);
}

// segments 10..19, 5 s each
const SEGMENTS: Segment[] = Array.from({ length: 10 }, (_, i) => ({ id: 10 + i, start: i * 5, end: i * 5 + 5, text: "x", firstWord: i, lastWord: i }));
const SCORES = { hook: 7, standalone: 8, payoff: 6, emotion: 5, clarity: 9 };

function candidate(overrides: Partial<LlmCandidate> = {}): LlmCandidate {
  return { startSegmentId: 10, endSegmentId: 15, title: "A title", hook: "A hook", reason: "Good.", scores: SCORES, ...overrides };
}

function validate(candidates: LlmCandidate[], lang: LanguageCode = "en") {
  return validateCandidates({ candidates, segments: SEGMENTS, windowIndex: 2, minSec: 20, maxSec: 60, lang });
}

describe("validateCandidates", () => {
  it("keeps a good candidate and adds times from the segments", () => {
    const { valid, errors } = validate([candidate()]);
    expect(errors).toEqual([]);
    expect(valid).toEqual([{ ...candidate(), start: 0, end: 30, windowIndex: 2 }]);
  });

  it("drops IDs that aren't in this window", () => {
    const { valid, errors } = validate([candidate({ endSegmentId: 42 }), candidate({ startSegmentId: 3 })]);
    expect(valid).toEqual([]);
    expect(errors).toEqual(["Clip 1 (10-42): segment 42 is not in this transcript part", "Clip 2 (3-15): segment 3 is not in this transcript part"]);
  });

  it("drops a start after the end", () => {
    expect(validate([candidate({ startSegmentId: 18, endSegmentId: 12 })]).errors[0]).toContain("comes after");
  });

  it("drops out-of-range durations but allows 20% slack for snapping", () => {
    // 16 s (= 20 × 0.8) and 50 s pass; 10 s and 5 s don't; 72 s (= 60 × 1.2) would need more segments than exist
    const { valid, errors } = validate([
      candidate({ startSegmentId: 10, endSegmentId: 11 }), // 10 s
      candidate({ startSegmentId: 10, endSegmentId: 13 }), // 20 s
      candidate({ startSegmentId: 10, endSegmentId: 19 }), // 50 s
      candidate({ startSegmentId: 19, endSegmentId: 19 }), // 5 s
    ]);
    expect(valid.map((c) => c.end - c.start)).toEqual([20, 50]);
    expect(errors).toHaveLength(2);
    expect(errors[0]).toBe("Clip 1 (10-11): lasts 10.0 s, it must be 20-60 s");

    const long = validateCandidates({ candidates: [candidate({ startSegmentId: 10, endSegmentId: 19 })], segments: SEGMENTS, windowIndex: 0, minSec: 10, maxSec: 30, lang: "en" });
    expect(long.valid).toEqual([]); // 50 s > 36 s
  });

  it("drops scores outside 1..10 or not whole", () => {
    expect(validate([candidate({ scores: { ...SCORES, hook: 11 } })]).errors[0]).toContain('"hook"');
    expect(validate([candidate({ scores: { ...SCORES, clarity: 7.5 } })]).errors[0]).toContain('"clarity"');
  });

  it("drops empty titles and hooks after normalizing", () => {
    expect(validate([candidate({ title: "   " })]).valid).toEqual([]);
    expect(validate([candidate({ hook: "\n" })]).valid).toEqual([]);
  });

  it.each([
    ["bn", "ক্ষ্মী"], // a conjunct that must not be split
    ["hi", "क्षत्रि"],
    ["en", "ab"],
  ] as const)("truncates long %s titles and hooks without splitting graphemes", (lang, unit) => {
    const long = unit.repeat(200);
    const { valid } = validate([candidate({ title: long, hook: long })], lang);
    const [kept] = valid;
    expect(countGraphemes(kept?.title ?? "", lang)).toBe(MAX_TITLE_GRAPHEMES);
    expect(countGraphemes(kept?.hook ?? "", lang)).toBe(MAX_HOOK_GRAPHEMES);
    // every cluster in the result is a whole cluster of the original
    const allowed = new Set(graphemes(unit, lang));
    expect(graphemes(kept?.title ?? "", lang).every((cluster) => allowed.has(cluster))).toBe(true);
  });

  it("normalizes titles to NFC and keeps ZWNJ", () => {
    const decomposed = "কো"; // কো in decomposed form
    const { valid } = validate([candidate({ title: `${decomposed} র‌যাব`, hook: "হুক" })], "bn");
    expect(valid[0]?.title).toBe(`${decomposed.normalize("NFC")} র‌যাব`);
  });
});

describe("lacksNativeScript", () => {
  it("flags bn/hi titles with no native letters, never en", () => {
    expect(lacksNativeScript("Money saving rule", "bn")).toBe(true);
    expect(lacksNativeScript("Money saving rule", "hi")).toBe(true);
    expect(lacksNativeScript("টাকা জমানোর rule", "bn")).toBe(false);
    expect(lacksNativeScript("पैसे बचाने का rule", "hi")).toBe(false);
    expect(lacksNativeScript("Money saving rule", "en")).toBe(false);
  });
});
