import type { LanguageCode } from "@shared/languages";
import type { Word } from "@shared/schemas";
import { describe, expect, it } from "vitest";
import { cleanTranscript, formatTime } from "./clean";

const LOUD = -20;
const QUIET = -70;

// loudness per 0.5 s window: loud everywhere except the given [from, to) second ranges
function curve(seconds: number, quiet: Array<[number, number]> = []) {
  return Array.from({ length: Math.ceil(seconds / 0.5) }, (_value, index) => {
    const at = index * 0.5;
    return quiet.some(([from, to]) => at >= from && at < to) ? QUIET : LOUD;
  });
}

// words laid out back to back, `step` seconds each, from `start`
function words(text: string, start = 0, step = 0.3): Word[] {
  return text.split(" ").map((w, index) => ({ w, s: start + index * step, e: start + (index + 1) * step }));
}

function clean(chunks: Word[][], options: { language?: LanguageCode; dbfs?: number[]; durationSec?: number } = {}) {
  const durationSec = options.durationSec ?? 120;
  return cleanTranscript({
    chunks: chunks.map((chunkWords) => ({ words: chunkWords })),
    language: options.language ?? "en",
    dbfs: options.dbfs ?? curve(durationSec),
    durationSec,
  });
}

function text(result: { words: Word[] }) {
  return result.words.map((word) => word.w).join(" ");
}

describe("normalizing (R6, R7)", () => {
  it("normalizes to NFC, keeps ZWJ and drops empty words", () => {
    const decomposed = "ক়"; // NFC composes this to য়'s sibling form; the point is it changes
    const result = clean([[
      { w: " র‍্যাব ", s: 0, e: 0.4 },
      { w: "   ", s: 0.4, e: 0.5 },
      { w: decomposed, s: 0.5, e: 0.8 },
    ]], { language: "bn" });
    expect(result.words.map((word) => word.w)).toEqual(["র‍্যাব", decomposed.normalize("NFC")]);
  });

  it("removes U+FFFD left over from bad bytes, with a warning (R6)", () => {
    const result = clean([[{ w: "নম�স্কার", s: 0, e: 0.5 }, { w: "�", s: 0.5, e: 0.6 }, { w: "বন্ধুরা", s: 0.6, e: 1 }]], { language: "bn" });
    expect(text(result)).toBe("নমস্কার বন্ধুরা");
    expect(JSON.stringify(result.words)).not.toContain("�");
    expect(result.warnings).toEqual(["Removed 2 unreadable characters from the transcript."]);
  });
});

describe("silence filter (R8)", () => {
  it("drops a word whose whole time range is silent, keeps one that touches speech", () => {
    const dbfs = curve(20, [[5, 9]]);
    const result = clean([[
      { w: "hello", s: 4.2, e: 4.9 },
      { w: "ghost", s: 6, e: 7.4 }, // silent, and so is the half second either side
      { w: "edge", s: 8.2, e: 9.2 }, // runs into speech at 9 s
    ]], { dbfs, durationSec: 20 });
    expect(text(result)).toBe("hello edge");
    expect(result.stats.silent).toBe(1);
  });

  it("keeps a sentence-final word whisper timed into the pause after it, even before a long pause", () => {
    // real whisper-cli 1.9.5 output: speech fell below -50 dBFS at 3.0 s, yet "videos." came back as 3.55–3.83 s
    const dbfs = curve(20, [[3, 8]]);
    const result = clean([[{ w: "short", s: 2.8, e: 3 }, { w: "videos.", s: 3.55, e: 3.83 }, { w: "ghost", s: 5, e: 5.6 }, { w: "Next", s: 8.1, e: 8.4 }]], { dbfs, durationSec: 20 });
    expect(text(result)).toBe("short videos. Next"); // "ghost", 2 s into the pause, still goes
  });

  it("treats words past the end of the loudness curve as silent", () => {
    expect(text(clean([[{ w: "late", s: 25, e: 26 }]], { dbfs: curve(20), durationSec: 30 }))).toBe("");
  });
});

describe("filler hallucinations at chunk edges (R8)", () => {
  it("drops 'Thank you for watching.' at a chunk's end when it sits in silence", () => {
    const speech = words("so that is all for today.", 50);
    const filler = words("Thank you for watching.", 58);
    const dbfs = curve(120, [[57.5, 62]]);
    const result = clean([[...speech, ...filler], words("Next chunk starts here.", 62)], { dbfs });
    expect(text(result)).toBe("so that is all for today. Next chunk starts here.");
    expect(result.stats.fillers).toBe(4);
  });

  it("keeps the same phrase when it is spoken over sound", () => {
    const result = clean([[...words("so that is all.", 50), ...words("Thank you for watching.", 58)]]);
    expect(text(result)).toBe("so that is all. Thank you for watching.");
  });

  it("keeps a filler phrase in the middle of a chunk, and drops the same one at the end", () => {
    // every word touches a loud window (so the silence filter keeps it), but most of the phrase is quiet
    const dbfs = curve(120, [[3, 3.5], [4, 4.5], [5, 5.5]]);
    const filler = words("Thank you for watching.", 3, 0.6);
    expect(text(clean([[...words("hello", 0), ...filler, ...words("and now more", 6)]], { dbfs }))).toBe("hello Thank you for watching. and now more");
    expect(text(clean([[...words("hello", 0), ...filler]], { dbfs }))).toBe("hello");
  });

  it("drops 'Subtitles by …' up to its sentence end, at the start of a chunk too", () => {
    const dbfs = curve(120, [[0, 2.5]]);
    const result = clean([[...words("Subtitles by the Amara.org community.", 0, 0.4), ...words("Welcome back everyone.", 3)]], { dbfs });
    expect(text(result)).toBe("Welcome back everyone.");
  });

  it("drops repeated fillers one after another", () => {
    const dbfs = curve(120, [[57, 70]]);
    const result = clean([[...words("bye.", 56), ...words("Thank you for watching.", 58), ...words("Thanks for watching!", 60)]], { dbfs });
    expect(text(result)).toBe("bye.");
  });

  it("does nothing for languages whose registry list is still empty", () => {
    const dbfs = curve(120, [[0, 120]]);
    // every word is silent, so the silence filter removes them; the filler step must not crash first
    expect(text(clean([words("ধন্যবাদ দেখার জন্য।", 0)], { language: "bn", dbfs }))).toBe("");
  });
});

describe("repetition loops (R8)", () => {
  it("keeps a 3-word phrase repeated 5 times once, with a warning that has the time but not the text", () => {
    const loop = Array.from({ length: 5 }, () => "and then we").join(" ");
    const result = clean([words(`intro words ${loop} outro`, 61)]);
    expect(text(result)).toBe("intro words and then we outro");
    expect(result.warnings).toEqual(["Removed a phrase repeated 5 times at 1:01 (Whisper sometimes loops)."]);
    expect(result.warnings.join()).not.toContain("then");
  });

  it("compares without case and punctuation, in Bangla and Hindi too", () => {
    const bn = clean([words("আমি জানি না, আমি জানি না। আমি জানি না আমি জানি না!", 0)], { language: "bn" });
    expect(text(bn)).toBe("আমি জানি না,");
    const hi = clean([words("मुझे नहीं पता मुझे नहीं पता मुझे नहीं पता मुझे नहीं पता बस", 0)], { language: "hi" });
    expect(text(hi)).toBe("मुझे नहीं पता बस");
  });

  it("leaves a phrase repeated 3 times alone, and never collapses 2-word repeats", () => {
    expect(text(clean([words("we can do it we can do it we can do it", 0)]))).toBe("we can do it we can do it we can do it");
    expect(text(clean([words("no no no no no no", 0)]))).toBe("no no no no no no");
  });

  it("finds a long looping sentence", () => {
    const sentence = "this is a much longer sentence that whisper keeps writing again";
    const result = clean([words(Array.from({ length: 4 }, () => sentence).join(" "), 0, 0.2)]);
    expect(text(result)).toBe(sentence);
  });
});

describe("times (R9)", () => {
  it("clamps overlaps to the previous end and times to the video", () => {
    const result = clean([[
      { w: "a", s: -0.2, e: 0.5 },
      { w: "b", s: 0.47, e: 0.9 },
      { w: "c", s: 9.8, e: 10.4 },
    ]], { durationSec: 10 });
    expect(result.words).toEqual([
      { w: "a", s: 0, e: 0.5 },
      { w: "b", s: 0.5, e: 0.9 },
      { w: "c", s: 9.8, e: 10 },
    ]);
  });

  it("gives a zero-length word time up to the next word, at most 0.5 s", () => {
    const result = clean([[
      { w: "videos.", s: 3.55, e: 3.55 },
      { w: "First,", s: 3.8, e: 4.1 },
      { w: "pause", s: 5, e: 5 },
      { w: "later", s: 9, e: 9.4 },
    ]]);
    expect(result.words).toEqual([
      { w: "videos.", s: 3.55, e: 3.8 },
      { w: "First,", s: 3.8, e: 4.1 },
      { w: "pause", s: 5, e: 5.5 },
      { w: "later", s: 9, e: 9.4 },
    ]);
  });

  it("drops a word that has no time left at all", () => {
    const result = clean([[{ w: "a", s: 1, e: 2 }, { w: "b", s: 1.5, e: 1.6 }, { w: "c", s: 2, e: 2.5 }]]);
    expect(text(result)).toBe("a c"); // b sits inside a, and c starts right where b would borrow to
    for (const [index, word] of result.words.entries()) {
      expect(word.e).toBeGreaterThan(word.s);
      if (index > 0) expect(word.s).toBeGreaterThanOrEqual(result.words[index - 1]!.e);
    }
  });
});

describe("formatTime", () => {
  it("prints m:ss, or h:mm:ss past an hour", () => {
    expect([0, 61.9, 3599, 3661].map(formatTime)).toEqual(["0:00", "1:01", "59:59", "1:01:01"]);
  });
});
