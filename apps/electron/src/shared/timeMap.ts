// SPEC-210 / ADR-0010: edited time (the clip as played) ↔ source time, through the main track's segments
import type { MainSegment, Word } from "./schemas";

const EPS = 1e-6;

function round3(value: number) {
  return Math.round(value * 1000) / 1000;
}

function editedDuration(main: MainSegment[]) {
  return round3(main.reduce((sum, segment) => sum + (segment.srcEnd - segment.srcStart), 0));
}

// each segment with where it starts in edited time
function offsets(main: MainSegment[]) {
  let at = 0;
  return main.map((segment) => {
    const item = { segment, at };
    at += segment.srcEnd - segment.srcStart;
    return item;
  });
}

// an edited time to source time; the clip's end maps to the last segment's end
function toSource(main: MainSegment[], t: number): number | undefined {
  const items = offsets(main);
  for (const [index, { segment, at }] of items.entries()) {
    const length = segment.srcEnd - segment.srcStart;
    const last = index === items.length - 1;
    if (t >= at - EPS && (t < at + length - EPS || (last && t <= at + length + EPS))) return round3(segment.srcStart + Math.max(0, t - at));
  }
  return undefined;
}

// a source time to edited time; undefined when that moment was cut out
function toEdited(main: MainSegment[], s: number): number | undefined {
  for (const { segment, at } of offsets(main)) {
    if (s >= segment.srcStart - EPS && s <= segment.srcEnd + EPS) return round3(at + Math.min(Math.max(0, s - segment.srcStart), segment.srcEnd - segment.srcStart));
  }
  return undefined;
}

// R4: a word belongs to the segment holding its midpoint; words in cut-out parts vanish
function wordsToEdited(main: MainSegment[], words: Word[]): Word[] {
  const items = offsets(main);
  const out: Word[] = [];
  for (const word of words) {
    const mid = (word.s + word.e) / 2;
    const hit = items.find(({ segment }) => mid >= segment.srcStart && mid < segment.srcEnd);
    if (!hit) continue;
    const { segment, at } = hit;
    const s = Math.max(word.s, segment.srcStart) - segment.srcStart + at;
    const e = Math.min(word.e, segment.srcEnd) - segment.srcStart + at;
    out.push({ ...word, s: round3(s), e: round3(e) });
  }
  return out;
}

// the reverse, for words edited on the clip: each maps through the segment holding its midpoint
function wordsToSource(main: MainSegment[], words: Word[]): Word[] {
  const items = offsets(main);
  const out: Word[] = [];
  for (const word of words) {
    const mid = (word.s + word.e) / 2;
    const hit = items.find(({ segment, at }) => mid >= at && mid < at + (segment.srcEnd - segment.srcStart));
    if (!hit) continue;
    const { segment, at } = hit;
    const length = segment.srcEnd - segment.srcStart;
    out.push({ ...word, s: round3(segment.srcStart + Math.max(0, word.s - at)), e: round3(segment.srcStart + Math.min(length, word.e - at)) });
  }
  return out;
}

export { editedDuration, toEdited, toSource, wordsToEdited, wordsToSource };
