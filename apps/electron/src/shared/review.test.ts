import { describe, expect, it } from "vitest";
import { countGraphemes } from "./languages";
import type { LanguageCode } from "./languages";
import { retimeWords } from "./retime";
import { snapTrim } from "./trim";

// five words, 1 s each with 0.5 s gaps: 0–1, 1.5–2.5, 3–4, 4.5–5.5, 6–7
function words(texts: string[]) {
  return texts.map((w, index) => ({ w, s: index * 1.5, e: index * 1.5 + 1 }));
}

const TEXTS: Record<LanguageCode, string[]> = {
  bn: ["আমি", "আজ", "ক্ষমা", "চাইছি", "সবার"],
  en: ["I", "want", "to", "say", "sorry"],
  hi: ["मैं", "आज", "क्षमा", "माँगता", "हूँ"],
};
const LIMITS = { minSec: 3, maxSec: 6, durationSec: 100 };

describe.each(["bn", "en", "hi"] as const)("snapTrim in %s (SPEC-150 R2)", (lang) => {
  const list = words(TEXTS[lang]);

  it("snaps a dragged start to the nearest word start, minus 0.15 s but not into the previous word", () => {
    expect(snapTrim(list, { start: 0, end: 7.3 }, { edge: "start", t: 2.9 }, LIMITS)).toEqual({ ok: true, start: 2.85, end: 7.3 });
    expect(snapTrim(list, { start: 2.85, end: 5.8 }, { edge: "start", t: 0.2 }, LIMITS)).toEqual({ ok: true, start: 0, end: 5.8 });
    // word 1 starts at 1.5; 0.15 s before it would be 1.35, but word 0 ends at 1, so 1.35 is fine
    expect(snapTrim(list, { start: 0, end: 5.8 }, { edge: "start", t: 1.6 }, LIMITS)).toEqual({ ok: true, start: 1.35, end: 5.8 });
  });

  it("keeps 0.02 s clear of the previous word when the gap is tight", () => {
    const tight = [{ w: list[0]!.w, s: 0, e: 1 }, { w: list[1]!.w, s: 1.05, e: 2 }, { w: list[2]!.w, s: 2.6, e: 5 }];
    expect(snapTrim(tight, { start: 0, end: 5.3 }, { edge: "start", t: 1.1 }, LIMITS)).toEqual({ ok: true, start: 1.02, end: 5.3 });
    expect(snapTrim(tight, { start: 0, end: 5.3 }, { edge: "end", t: 2 }, { ...LIMITS, minSec: 1 })).toEqual({ ok: true, start: 0, end: 2.3 });
  });

  it("snaps a dragged end to the nearest word end, plus 0.3 s but not into the next word", () => {
    // word 2 ends at 4, word 3 starts at 4.5: 4.3 is fine
    expect(snapTrim(list, { start: 0, end: 7 }, { edge: "end", t: 4.1 }, LIMITS)).toEqual({ ok: true, start: 0, end: 4.3 });
  });

  it("stops at the length limits and says why", () => {
    expect(snapTrim(list, { start: 0, end: 7 }, { edge: "end", t: 2.4 }, LIMITS)).toEqual({ ok: false, reason: "too-short", start: 0, end: 7 });
    expect(snapTrim(list, { start: 2.85, end: 4.3 }, { edge: "start", t: -1 }, { ...LIMITS, maxSec: 3 })).toMatchObject({ ok: false, reason: "too-long" });
  });
});

describe.each(["bn", "en", "hi"] as const)("retimeWords in %s (SPEC-150 R3)", (lang) => {
  const list = words(TEXTS[lang]);
  const span = { start: 0, end: 7.3 };

  it("keeps every time when the text is unchanged", () => {
    expect(retimeWords(list, TEXTS[lang].join(" "), lang, span)).toEqual(list);
  });

  it("keeps unchanged words' times and gives a replaced word its predecessor's slot", () => {
    const edited = [...TEXTS[lang]];
    edited[2] = lang === "en" ? "finally" : TEXTS[lang][2] + TEXTS[lang][2]; // a different whole word
    const result = retimeWords(list, edited.join(" "), lang, span);
    expect(result.map((word) => word.w)).toEqual(edited);
    for (const index of [0, 1, 3, 4]) expect([result[index]?.s, result[index]?.e]).toEqual([list[index]?.s, list[index]?.e]);
    expect([result[2]?.s, result[2]?.e]).toEqual([3, 4]);
  });

  it("splits a stretch of new words by grapheme count, never cutting a word", () => {
    // replace word 2 with two words of different lengths: the longer one gets more time
    const short = lang === "en" ? "so" : TEXTS[lang][1] as string;
    const long = lang === "en" ? "incredibly" : TEXTS[lang][2] as string + TEXTS[lang][3];
    const edited = [TEXTS[lang][0], TEXTS[lang][1], short, long, TEXTS[lang][3], TEXTS[lang][4]].join(" ");
    const result = retimeWords(list, edited, lang, span);
    expect(result.map((word) => word.w)).toEqual(edited.split(" "));
    const a = result[2];
    const b = result[3];
    expect(a?.s).toBe(3);
    expect(b?.e).toBe(4);
    const share = countGraphemes(short, lang) / (countGraphemes(short, lang) + countGraphemes(long, lang));
    expect(((a?.e ?? 0) - (a?.s ?? 0)) / 1).toBeCloseTo(share, 2);
  });

  it("drops deleted words and fits an insertion into the gap between its neighbours", () => {
    const deleted = retimeWords(list, [TEXTS[lang][0], TEXTS[lang][2], TEXTS[lang][4]].join(" "), lang, span);
    expect(deleted).toEqual([list[0], list[2], list[4]]);
    const inserted = retimeWords(list, [TEXTS[lang][0], "OK", ...TEXTS[lang].slice(1)].join(" "), lang, span);
    expect(inserted[1]).toEqual({ w: "OK", s: 1, e: 1.5 }); // the 0.5 s gap after word 0
  });
});
