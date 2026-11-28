import type { LanguageCode } from "@shared/languages";
import type { Candidate, Segment, Word } from "@shared/schemas";
import { describe, expect, it } from "vitest";
import { findPauses, MID_THOUGHT_FLAG, snapClips, snapEdges, startsMidThought } from "./snap";
import type { SnapInput, Span } from "./snap";

// one word per segment: enough to test the edge rules without sentence logic
function oneWordSegments(spans: Array<[number, number]>, texts: string[] = []) {
  const words: Word[] = spans.map(([s, e], index) => ({ w: texts[index] ?? `word${index}`, s, e }));
  const segments: Segment[] = words.map((word, index) => ({ id: index, start: word.s, end: word.e, text: word.w, firstWord: index, lastWord: index }));
  return { words, segments };
}

function inputFor(spans: Array<[number, number]>, overrides: Partial<SnapInput> = {}): SnapInput {
  return { ...oneWordSegments(spans), pauses: [], durationSec: 1000, lang: "en", minSec: 1, maxSec: 1000, ...overrides };
}

function candidate(id: string, startSegmentId: number, endSegmentId: number, total = 70): Candidate {
  const scores = { hook: 7, standalone: 7, payoff: 7, emotion: 7, clarity: 7 };
  return { id, startSegmentId, endSegmentId, title: `Title ${id}`, hook: `Hook ${id}`, reason: "", scores, start: 0, end: 0, total, windowIndex: 0 };
}

// 10 s words, 0.5 s apart: segment i runs from 10.5 i to 10.5 i + 10
function tenSecondSegments(count: number) {
  return Array.from({ length: count }, (_, index): [number, number] => [index * 10.5, index * 10.5 + 10]);
}

describe("snapEdges (R1, R2)", () => {
  it("leads by 0.15 s and trails by 0.30 s when there is room", () => {
    expect(snapEdges(inputFor([[0, 1], [5, 6], [10, 11]]), 1, 1)).toEqual({ start: 4.85, end: 6.3 });
  });

  it("stays 0.02 s clear of the neighbouring words", () => {
    expect(snapEdges(inputFor([[0, 4.95], [5, 6], [6.1, 7]]), 1, 1)).toEqual({ start: 4.97, end: 6.08 });
  });

  it("stays inside the video", () => {
    expect(snapEdges(inputFor([[0.1, 1]], { durationSec: 1.2 }), 0, 0)).toEqual({ start: 0, end: 1.2 });
  });
});

describe("findPauses", () => {
  it("finds runs of windows under -40 dBFS", () => {
    expect(findPauses([-20, -45, -50, -20, -41, -39.9, -60], 0.5)).toEqual([
      { start: 0.5, end: 1.5 },
      { start: 2, end: 2.5 },
      { start: 3, end: 3.5 },
    ]);
  });

  it("ignores runs shorter than 0.25 s", () => {
    expect(findPauses([-20, -60, -20], 0.2)).toEqual([]);
    expect(findPauses([-20, -60, -60, -20], 0.2)).toEqual([{ start: 0.2, end: 0.6000000000000001 }]);
  });
});

describe("pause snapping (R3)", () => {
  const spans: Array<[number, number]> = [[0, 5], [10, 20], [25, 30]];

  it("moves both edges into the middle of nearby pauses", () => {
    const pauses: Span[] = findPauses([...Array<number>(19).fill(-20), -50, ...Array<number>(20).fill(-20), -50, -20], 0.5);
    expect(pauses).toEqual([{ start: 9.5, end: 10 }, { start: 20, end: 20.5 }]);
    expect(snapEdges(inputFor(spans, { pauses }), 1, 1)).toEqual({ start: 9.75, end: 20.25 });
  });

  it("uses only the part of a long pause within 0.8 s, so no long dead air is added", () => {
    const pauses: Span[] = [{ start: 5, end: 10 }, { start: 20, end: 25 }];
    // start zone 9.05..10, end zone 20..21.1
    expect(snapEdges(inputFor(spans, { pauses }), 1, 1)).toEqual({ start: 9.525, end: 20.55 });
  });

  it("ignores pauses further than 0.8 s away", () => {
    const pauses: Span[] = [{ start: 7, end: 8.9 }, { start: 21.2, end: 22 }];
    expect(snapEdges(inputFor(spans, { pauses }), 1, 1)).toEqual({ start: 9.85, end: 20.3 });
  });

  it("never moves an edge into a neighbouring word", () => {
    const pauses: Span[] = [{ start: 4, end: 10 }];
    expect(snapEdges(inputFor([[0, 9.9], [10, 20]], { pauses }), 1, 1).start).toBe(9.92);
  });
});

describe("length limits (R4)", () => {
  it("adds the next segment to a clip that is too short", () => {
    const { clips } = snapClips([candidate("c01", 0, 0)], inputFor(tenSecondSegments(4), { minSec: 20, maxSec: 60 }));
    expect(clips[0]).toMatchObject({ firstSegment: 0, lastSegment: 1, start: 0, end: 20.8 });
  });

  it("adds the previous segment at the end of the video", () => {
    const { clips } = snapClips([candidate("c01", 2, 2)], inputFor(tenSecondSegments(3), { minSec: 20, maxSec: 60, durationSec: 40 }));
    expect(clips[0]).toMatchObject({ firstSegment: 1, lastSegment: 2, start: 10.35, end: 31.3 });
  });

  it("drops trailing segments from a clip that is too long", () => {
    const { clips } = snapClips([candidate("c01", 0, 5)], inputFor(tenSecondSegments(8), { minSec: 20, maxSec: 40 }));
    expect(clips[0]).toMatchObject({ firstSegment: 0, lastSegment: 2, start: 0, end: 31.3 });
  });

  it("drops a clip that can't fit, and reports it", () => {
    const { clips, dropped } = snapClips(
      [candidate("c01", 0, 0), candidate("c02", 1, 2)],
      inputFor(tenSecondSegments(4), { minSec: 12, maxSec: 15 }),
    );
    expect(clips).toEqual([]);
    expect(dropped).toEqual(["c01", "c02"]);
  });
});

describe("starts mid-thought (R5, R7)", () => {
  const openings: Record<LanguageCode, [string, string]> = {
    bn: ["কিন্তু", "আজ"],
    en: ["But,", "Today"],
    hi: ["लेकिन", "आज"],
  };

  it.each(["bn", "en", "hi"] as const)("flags a %s clip that opens with a continuation word and re-sorts", (lang) => {
    const [continuation, plain] = openings[lang];
    const { words, segments } = oneWordSegments([[0, 10], [20, 30]], [continuation, plain]);
    const input: SnapInput = { words, segments, pauses: [], durationSec: 40, lang, minSec: 5, maxSec: 60 };
    const { clips } = snapClips([candidate("c01", 0, 0, 80), candidate("c02", 1, 1, 78)], input);

    expect(clips.map((clip) => [clip.id, clip.total, clip.flags])).toEqual([
      ["c02", 78, []],
      ["c01", 77, [MID_THOUGHT_FLAG]],
    ]);
  });

  it("matches without case or surrounding punctuation, and only whole words", () => {
    expect(startsMidThought("AND", "en")).toBe(true);
    expect(startsMidThought("\"so…", "en")).toBe(true);
    expect(startsMidThought("Android", "en")).toBe(false);
    expect(startsMidThought("কিন্তু,", "bn")).toBe(true);
    expect(startsMidThought("लेकिन।", "hi")).toBe(true);
  });
});

// a small seeded PRNG, so a failing case can be reproduced from its seed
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

describe("edges never cut inside a word (property)", () => {
  it.each(Array.from({ length: 200 }, (_, index) => index + 1))("seed %i", (seed) => {
    const next = random(seed);
    const ms = (value: number) => Math.round(value * 1000) / 1000;

    // words on a millisecond grid, gaps from 0 to 1.2 s, grouped into 1–8 word segments
    const words: Word[] = [];
    let time = ms(next() * 2);
    const count = 20 + Math.floor(next() * 200);
    for (let index = 0; index < count; index += 1) {
      const end = ms(time + 0.05 + next() * 0.6);
      words.push({ w: `w${index}`, s: time, e: end });
      time = ms(end + (next() < 0.3 ? 0 : next() * 1.2));
    }
    const segments: Segment[] = [];
    for (let first = 0; first < words.length; ) {
      const last = Math.min(words.length - 1, first + Math.floor(next() * 8));
      segments.push({ id: segments.length, start: (words[first] as Word).s, end: (words[last] as Word).e, text: "x", firstWord: first, lastWord: last });
      first = last + 1;
    }
    const durationSec = ms(time + next() * 2);
    const dbfs = Array.from({ length: Math.ceil(durationSec / 0.5) }, () => (next() < 0.3 ? -60 : -20));
    const minSec = 2 + next() * 10;
    const input: SnapInput = { words, segments, pauses: findPauses(dbfs, 0.5), durationSec, lang: "en", minSec, maxSec: minSec + next() * 30 };
    const candidates = Array.from({ length: 5 }, (_, index) => {
      const a = Math.floor(next() * segments.length);
      const b = Math.min(segments.length - 1, a + Math.floor(next() * 6));
      return candidate(`c0${index + 1}`, a, b);
    });

    const { clips, dropped } = snapClips(candidates, input);
    expect(clips.length + dropped.length).toBe(candidates.length);
    for (const clip of clips) {
      for (const word of words) {
        expect(word.s < clip.start && clip.start < word.e, `start ${clip.start} inside ${word.s}-${word.e}`).toBe(false);
        expect(word.s < clip.end && clip.end < word.e, `end ${clip.end} inside ${word.s}-${word.e}`).toBe(false);
      }
      const first = words[(segments[clip.firstSegment] as Segment).firstWord] as Word;
      const last = words[(segments[clip.lastSegment] as Segment).lastWord] as Word;
      expect(clip.start).toBeLessThanOrEqual(first.s);
      expect(clip.end).toBeGreaterThanOrEqual(last.e);
      expect(clip.end - clip.start).toBeGreaterThanOrEqual(input.minSec);
      expect(clip.end - clip.start).toBeLessThanOrEqual(input.maxSec);
    }
  });
});
