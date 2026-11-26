import { LANGUAGE_CODES, normalizeText } from "@shared/languages";
import type { LanguageCode } from "@shared/languages";
import type { Segment, Word } from "@shared/schemas";
import { describe, expect, it } from "vitest";
import { MAX_SEC, segmentWords } from "./segment";

const WORD_SEC = 0.3;
const GAP_SEC = 0.1;

type Part = string | number | [text: string, length: number];

const round = (value: number) => Math.round(value * 1000) / 1000;

// words 0.3 s long, 0.1 s apart; a number sets the pause before the next word, a tuple the word's length
function speak(parts: Part[], start = 0): Word[] {
  const words: Word[] = [];
  let gap: number | undefined;
  for (const part of parts) {
    if (typeof part === "number") {
      gap = part;
      continue;
    }
    const [w, length] = typeof part === "string" ? [part, WORD_SEC] : part;
    const last = words.at(-1);
    const s = last ? round(last.e + (gap ?? GAP_SEC)) : start;
    words.push({ w, s, e: round(s + length) });
    gap = undefined;
  }
  return words;
}

const SAY: Record<LanguageCode, { first: string[]; second: string[]; yes: string; runOn: string[] }> = {
  bn: {
    first: ["আজ", "আমরা", "ভাত", "খাব।"],
    second: ["তারপর", "বাজারে", "যাব।"],
    yes: "হ্যাঁ।",
    runOn: ["আমি", "আজ", "বাজারে", "গেলাম", "সেখানে", "অনেক", "মানুষ", "ছিল"],
  },
  en: {
    first: ["Today", "we", "eat", "rice."],
    second: ["Then", "we", "shop."],
    yes: "Yes.",
    runOn: ["I", "went", "to", "the", "market", "and", "there", "were"],
  },
  hi: {
    first: ["आज", "हम", "खाना", "खाएँगे।"],
    second: ["फिर", "बाजार", "जाएँगे।"],
    yes: "हाँ।",
    runOn: ["मैं", "आज", "बाजार", "गया", "वहाँ", "बहुत", "लोग", "थे"],
  },
};

// `count` unpunctuated words cycling through the language's vocabulary
function runOn(language: LanguageCode, count: number) {
  const vocabulary = SAY[language].runOn;
  return Array.from({ length: count }, (_value, index) => vocabulary[index % vocabulary.length] as string);
}

const texts = (segments: Segment[]) => segments.map((segment) => segment.text);
const lastWords = (segments: Segment[]) => segments.map((segment) => segment.lastWord);
const length = (segment: Segment) => segment.end - segment.start;

// deterministic pseudo-random numbers, so the invariant test is reproducible
function mulberry32(seed: number) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// a long, messy transcript: mixed word lengths, sentence ends, short and long pauses, long run-ons
function messyTranscript(language: LanguageCode, seed: number, count: number): Word[] {
  const random = mulberry32(seed);
  const enders = language === "en" ? [".", "?", "!", "…"] : ["।", "॥", "?", "!", "."];
  const vocabulary = [...SAY[language].first, ...SAY[language].runOn].map((word) => word.replace(/[।.]$/u, ""));
  const words: Word[] = [];
  let at = random() * 2;
  for (let index = 0; index < count; index += 1) {
    const roll = random();
    const gap = roll < 0.08 ? 0.8 + random() * 2 : roll < 0.2 ? 0.3 + random() * 0.5 : random() * 0.2;
    if (index > 0) at += gap;
    const length = 0.1 + random() * 0.7;
    const ends = random() < 0.1;
    const w = `${vocabulary[Math.floor(random() * vocabulary.length)]}${ends ? enders[Math.floor(random() * enders.length)] : ""}`;
    words.push({ w, s: round(at), e: round(at + length) });
    at += length;
  }
  return words;
}

describe("segmentWords: sentence ends (R1)", () => {
  it.each(LANGUAGE_CODES)("splits %s after each sentence end", (language) => {
    const { first, second } = SAY[language];
    const segments = segmentWords(speak([...first, ...second]), language);
    expect(texts(segments)).toEqual([first.join(" "), second.join(" ")]);
    expect(lastWords(segments)).toEqual([first.length - 1, first.length + second.length - 1]);
  });

  it("splits Bangla and Hindi at the danda and the double danda", () => {
    expect(texts(segmentWords(speak(["আজ", "আমরা", "ভাত", "খাব॥", "তারপর", "বাজারে", "যাব।"]), "bn"))).toEqual([
      "আজ আমরা ভাত খাব॥",
      "তারপর বাজারে যাব।",
    ]);
    expect(texts(segmentWords(speak(["आज", "हम", "खाना", "खाएँगे॥", "फिर", "बाजार", "जाएँगे।"]), "hi"))).toEqual([
      "आज हम खाना खाएँगे॥",
      "फिर बाजार जाएँगे।",
    ]);
  });

  it("treats a full stop as a sentence end in Bangla and Hindi too", () => {
    expect(segmentWords(speak(["আজ", "আমরা", "ভাত", "খাব.", "তারপর", "বাজারে", "যাব।"]), "bn")).toHaveLength(2);
    expect(segmentWords(speak(["आज", "हम", "खाना", "खाएँगे.", "फिर", "बाजार", "जाएँगे।"]), "hi")).toHaveLength(2);
  });

  it("keeps 'Dr. Rahman said…' in one English segment", () => {
    const words = speak(["Dr.", "Rahman", "said", "the", "trial", "worked.", "Mr.", "Khan", "agreed", "e.g.", "on", "dosage."]);
    expect(texts(segmentWords(words, "en"))).toEqual(["Dr. Rahman said the trial worked.", "Mr. Khan agreed e.g. on dosage."]);
  });

  it("doesn't end an English sentence at a danda", () => {
    expect(segmentWords(speak(["this", "is", "a।", "test", "here"]), "en")).toHaveLength(1);
  });
});

describe("segmentWords: pauses (R2)", () => {
  it.each(LANGUAGE_CODES)("splits unpunctuated %s at a 1.0 s pause but not at 0.7 s", (language) => {
    const words = speak([...runOn(language, 4), 0.7, ...runOn(language, 4), 1.0, ...runOn(language, 4)]);
    expect(lastWords(segmentWords(words, language))).toEqual([7, 11]);
  });

  it("splits at a pause of exactly 0.8 s", () => {
    const words = speak([...runOn("bn", 4), 0.8, ...runOn("bn", 4)]);
    expect(lastWords(segmentWords(words, "bn"))).toEqual([3, 7]);
  });
});

describe("segmentWords: maximum length (R3)", () => {
  it.each(LANGUAGE_CODES)("splits a 40 s %s run-on sentence at its longest pauses", (language) => {
    const words = runOn(language, 100);
    const parts: Part[] = [...words.slice(0, 31), 0.6, ...words.slice(31, 61), 0.5, ...words.slice(61, 81), 0.7, ...words.slice(81)];
    const segments = segmentWords(speak(parts), language);
    expect(segments.at(-1)!.end).toBeGreaterThan(40);
    expect(lastWords(segments)).toEqual([30, 60, 80, 99]);
    for (const segment of segments) expect(length(segment)).toBeLessThanOrEqual(MAX_SEC);
  });

  it("splits at the word nearest the middle when no pause reaches 0.2 s", () => {
    const segments = segmentWords(speak(runOn("hi", 50)), "hi");
    expect(lastWords(segments)).toEqual([24, 49]);
  });

  it("breaks a tie between equal pauses at the one nearest the middle", () => {
    const parts = runOn("en", 50).flatMap((word, index): Part[] => (index === 0 ? [word] : [0.3, word]));
    expect(lastWords(segmentWords(speak(parts), "en"))).toEqual([24, 49]);
  });

  it("leaves a single word longer than 15 s alone", () => {
    const segments = segmentWords([{ w: "আআআ", s: 0, e: 16 }], "bn");
    expect(segments).toEqual([{ id: 0, start: 0, end: 16, text: "আআআ", firstWord: 0, lastWord: 0 }]);
  });
});

describe("segmentWords: minimum length (R4)", () => {
  it.each(LANGUAGE_CODES)("merges a 0.4 s %s 'yes' into the following segment", (language) => {
    const { yes, second } = SAY[language];
    const segments = segmentWords(speak([[yes, 0.4], 1.0, ...second]), language);
    expect(texts(segments)).toEqual([[yes, ...second].join(" ")]);
  });

  it.each(LANGUAGE_CODES)("merges a 0.4 s %s 'yes' at the end into the previous segment", (language) => {
    const { yes, first } = SAY[language];
    const segments = segmentWords(speak([...first, 1.0, [yes, 0.4]]), language);
    expect(texts(segments)).toEqual([[...first, yes].join(" ")]);
  });

  it("merges into the previous segment when the following merge would pass 15 s", () => {
    const long = [...runOn("bn", 35), "ছিল।"]; // 36 words: 14.3 s
    const segments = segmentWords(speak([...SAY.bn.second, 1.0, ["হ্যাঁ।", 0.4], 1.0, ...long]), "bn");
    expect(texts(segments)).toEqual([[...SAY.bn.second, "হ্যাঁ।"].join(" "), long.join(" ")]);
  });

  it("leaves a short segment alone when both merges would pass 15 s", () => {
    const long = [...runOn("hi", 35), "थे।"];
    const segments = segmentWords(speak([...long, 1.0, ["हाँ।", 0.4], 1.0, ...long]), "hi");
    expect(texts(segments)).toEqual([long.join(" "), "हाँ।", long.join(" ")]);
  });

  it("keeps merging while the result is still under 1.0 s", () => {
    const segments = segmentWords(speak(["হ্যাঁ।", "ঠিক।", 1.0, ...SAY.bn.second]), "bn");
    expect(texts(segments)).toEqual([["হ্যাঁ।", "ঠিক।", ...SAY.bn.second].join(" ")]);
  });

  it("keeps a transcript shorter than 1.0 s as one segment", () => {
    expect(texts(segmentWords(speak(["Yes."]), "en"))).toEqual(["Yes."]);
  });
});

describe("segmentWords: output", () => {
  it("gives each segment its words' times and indices (R5)", () => {
    const words = speak([...SAY.en.first, ...SAY.en.second], 3);
    expect(segmentWords(words, "en")).toEqual([
      { id: 0, start: 3, end: 4.5, text: "Today we eat rice.", firstWord: 0, lastWord: 3 },
      { id: 1, start: 4.6, end: 5.7, text: "Then we shop.", firstWord: 4, lastWord: 6 },
    ]);
  });

  it("joins words with single spaces and normalizes the text (R6)", () => {
    const words = speak([" আমি ", "র‍্যাপ", "গাই।"]); // ZWJ must survive: র‍্যাপ
    expect(segmentWords(words, "bn")[0]!.text).toBe("আমি র‍্যাপ গাই।");
    expect(segmentWords(speak(["Café", "time."]), "en")[0]!.text).toBe("Café time.");
  });

  it("returns no segments for no words", () => {
    expect(segmentWords([], "bn")).toEqual([]);
  });

  it.each(LANGUAGE_CODES)("numbers %s segments 0..n−1 and covers every word once, in order (R5, R7)", (language) => {
    for (const seed of [1, 2, 3]) {
      const words = messyTranscript(language, seed, 600);
      const copy = structuredClone(words);
      const segments = segmentWords(words, language);

      expect(words).toEqual(copy); // the input is left alone
      expect(segmentWords(words, language)).toEqual(segments); // R7: deterministic
      expect(segments.map((segment) => segment.id)).toEqual(segments.map((_segment, index) => index));
      expect(segments[0]!.firstWord).toBe(0);
      expect(segments.at(-1)!.lastWord).toBe(words.length - 1);
      segments.forEach((segment, index) => {
        if (index > 0) expect(segment.firstWord).toBe(segments[index - 1]!.lastWord + 1);
        expect(segment.lastWord).toBeGreaterThanOrEqual(segment.firstWord);
        const own = words.slice(segment.firstWord, segment.lastWord + 1);
        expect(segment.start).toBe(own[0]!.s);
        expect(segment.end).toBe(own.at(-1)!.e);
        expect(segment.text).toBe(normalizeText(own.map((word) => word.w).join(" ")));
        expect(length(segment)).toBeLessThanOrEqual(MAX_SEC + 1e-9);
      });
    }
  });
});
