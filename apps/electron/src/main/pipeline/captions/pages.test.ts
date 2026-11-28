import { countGraphemes, LANGUAGES } from "@shared/languages";
import type { LanguageCode } from "@shared/languages";
import type { Word } from "@shared/schemas";
import { describe, expect, it } from "vitest";
import { breakLines, buildPages, clipWords } from "./pages";

// words back to back, 0.3 s each with 0.1 s gaps, so no pause or time limit splits a page by accident
function timed(texts: string[], step = 0.4): Word[] {
  return texts.map((w, index) => ({ w, s: Math.round(index * step * 1000) / 1000, e: Math.round((index * step + 0.3) * 1000) / 1000 }));
}

const SENTENCES: Record<LanguageCode, string> = {
  bn: "ক্ষমা করবেন আমি স্ট্রেস নিচ্ছি না freelancing শুরু করুন আজকের আলোচনায় আমরা কথা বলব আন্তর্জাতিকীকরণপ্রক্রিয়াসমূহেরপরিপ্রেক্ষিতে",
  en: "Nobody tells you this about your first client internationalization matters",
  hi: "क्षमा कीजिए श्रद्धा से कहता हूँ freelancing शुरू करें आज की चर्चा में हम बात करेंगे अंतर्राष्ट्रीयकरणप्रक्रियाओं",
};

describe("buildPages: lines (R2, R4)", () => {
  it.each(["bn", "en", "hi"] as const)("never splits a %s word and keeps lines within the limit", (lang) => {
    const texts = SENTENCES[lang].split(" ");
    const pages = buildPages(timed(texts, 0.2), lang, 100);
    const max = LANGUAGES[lang].captionMaxGraphemesPerLine;

    expect(pages.flatMap((page) => page.lines.flatMap((line) => line.split(" ")))).toEqual(texts);
    for (const page of pages) {
      expect(page.lines.length).toBeGreaterThanOrEqual(1);
      expect(page.lines.length).toBeLessThanOrEqual(2);
      for (const line of page.lines) {
        if (line.includes(" ")) expect(countGraphemes(line, lang)).toBeLessThanOrEqual(max);
      }
    }
  });

  it("gives a Bangla word longer than a line a line of its own, unsplit", () => {
    const long = "আন্তর্জাতিকীকরণপ্রক্রিয়াসমূহেরপরিপ্রেক্ষিতে";
    expect(countGraphemes(long, "bn")).toBeGreaterThan(LANGUAGES.bn.captionMaxGraphemesPerLine);
    expect(breakLines(["আমরা", long], "bn")).toEqual([["আমরা"], [long]]);
    expect(buildPages(timed([long]), "bn", 10).map((page) => page.lines)).toEqual([[long]]);
  });

  it("keeps a short page on one line and balances two lines", () => {
    expect(breakLines(["Nobody", "tells", "you"], "en")).toEqual([["Nobody", "tells", "you"]]);
    expect(breakLines("Nobody tells you this about your".split(" "), "en")).toEqual([
      ["Nobody", "tells", "you"],
      ["this", "about", "your"],
    ]);
  });

  it("starts a new page when the next word doesn't fit in two lines", () => {
    const pages = buildPages(timed("one two three four five six seven eight nine ten eleven twelve".split(" "), 0.2), "en", 10);
    expect(pages.map((page) => page.lines)).toEqual([
      ["one two three four", "five six seven eight"],
      ["nine ten", "eleven twelve"],
    ]);
  });
});

describe("buildPages: page breaks (R3)", () => {
  it.each([
    ["bn", ["আমি", "যাব।", "তুমি", "এসো"]],
    ["en", ["I", "go.", "You", "come"]],
    ["hi", ["मैं", "जाऊँगा।", "तुम", "आओ"]],
  ] as const)("starts a new page after a %s sentence end", (lang, texts) => {
    expect(buildPages(timed([...texts]), lang, 10).map((page) => page.lines)).toEqual([
      [`${texts[0]} ${texts[1]}`],
      [`${texts[2]} ${texts[3]}`],
    ]);
  });

  it("starts a new page at a pause of 0.4 s", () => {
    const words: Word[] = [{ w: "a", s: 0, e: 0.3 }, { w: "b", s: 0.69, e: 1 }, { w: "c", s: 1.4, e: 1.6 }];
    expect(buildPages(words, "en", 10).map((page) => page.lines)).toEqual([["a b"], ["c"]]);
  });

  it("starts a new page once a page has been up for 2.5 s", () => {
    const pages = buildPages(timed(["a", "b", "c", "d", "e", "f", "g", "h"]), "en", 10);
    expect(pages.map((page) => page.lines)).toEqual([["a b c d e f"], ["g h"]]); // g would end 2.7 s after the page began
  });
});

describe("page timing", () => {
  it("shows a page until the next one when it follows closely, and holds 0.4 s otherwise", () => {
    const words: Word[] = [{ w: "One.", s: 0, e: 0.5 }, { w: "Two.", s: 0.7, e: 1 }, { w: "Three", s: 3, e: 3.5 }];
    expect(buildPages(words, "en", 3.6)).toEqual([
      { start: 0, end: 0.7, lines: ["One."], lineWords: [[{ text: "One.", start: 0 }]] },
      { start: 0.7, end: 1.4, lines: ["Two."], lineWords: [[{ text: "Two.", start: 0.7 }]] },
      { start: 3, end: 3.6, lines: ["Three"], lineWords: [[{ text: "Three", start: 3 }]] },
    ]);
  });

  it.each([
    ["bn", "আমি আজ তোমাকে একটা গল্প বলব যেটা কেউ জানে না"],
    ["hi", "मैं आज तुम्हें एक कहानी सुनाऊँगा जो कोई नहीं जानता"],
    ["en", "Nobody tells you this about your first client ever"],
  ] as const)("keeps every %s word's start time, line by line, matching the lines (R7)", (lang, text) => {
    const words: Word[] = text.split(" ").map((w, index) => ({ w, s: index * 0.3, e: index * 0.3 + 0.25 }));
    const [page] = buildPages(words, lang, 10);
    expect(page?.lineWords?.map((line) => line.map((word) => word.text).join(" "))).toEqual(page?.lines);
    expect(page?.lineWords?.flat().map((word) => word.start)).toEqual(words.slice(0, page?.lineWords?.flat().length).map((word) => word.s));
  });
});

describe("clipWords (R1)", () => {
  it("keeps the clip's words and shifts them to clip time", () => {
    const words: Word[] = [{ w: "a", s: 9, e: 9.8 }, { w: "b", s: 10, e: 10.5 }, { w: "c", s: 12, e: 12.4 }, { w: "d", s: 13, e: 13.5 }];
    expect(clipWords(words, 9.85, 12.7)).toEqual([{ w: "b", s: 0.15, e: 0.65 }, { w: "c", s: 2.15, e: 2.55 }]);
  });
});
