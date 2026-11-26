import { isSentenceEnd, normalizeText } from "@shared/languages";
import type { LanguageCode } from "@shared/languages";
import type { Segment, Word } from "@shared/schemas";

const PAUSE_SEC = 0.8; // R2
const MAX_SEC = 15; // R3
const REAL_PAUSE_SEC = 0.2; // R3: shorter gaps are just word spacing, so cut in the middle instead
const MIN_SEC = 1; // R4
const EPSILON = 1e-6; // word times are float sums: 2.3 − 1.5 must still count as a 0.8 s pause

// a run of words, by index, both ends included
type Span = { first: number; last: number };

function spanLength(words: Word[], first: number, last: number) {
  return words[last]!.e - words[first]!.s;
}

function gapAfter(words: Word[], index: number) {
  return words[index + 1]!.s - words[index]!.e;
}

// R1, R2: a segment ends after a sentence end or before a long pause
function splitAtEnds(words: Word[], language: LanguageCode) {
  const spans: Span[] = [];
  let first = 0;
  for (let index = 0; index < words.length; index += 1) {
    const isLast = index === words.length - 1;
    if (isLast || isSentenceEnd(words[index]!.w, language) || gapAfter(words, index) >= PAUSE_SEC - EPSILON) {
      spans.push({ first, last: index });
      first = index + 1;
    }
  }
  return spans;
}

// R3: the word to cut after; the longest pause, or the middle when nothing counts as a pause.
// Ties go to the gap nearest the middle, then the earlier one, so the result is deterministic
function cutAfter(words: Word[], span: Span) {
  const middle = (words[span.first]!.s + words[span.last]!.e) / 2;
  let longest = -Infinity;
  for (let index = span.first; index < span.last; index += 1) longest = Math.max(longest, gapAfter(words, index));
  const byPause = longest >= REAL_PAUSE_SEC - EPSILON;

  let best = span.first;
  let bestDistance = Infinity;
  for (let index = span.first; index < span.last; index += 1) {
    if (byPause && gapAfter(words, index) < longest - EPSILON) continue;
    const distance = Math.abs((words[index]!.e + words[index + 1]!.s) / 2 - middle);
    if (distance < bestDistance - EPSILON) {
      best = index;
      bestDistance = distance;
    }
  }
  return best;
}

// R3: split until every part fits; a stack instead of recursion, so a huge run-on can't overflow it
function splitLong(words: Word[], span: Span) {
  const done: Span[] = [];
  const todo = [span];
  for (let current = todo.pop(); current; current = todo.pop()) {
    if (current.first === current.last || spanLength(words, current.first, current.last) <= MAX_SEC + EPSILON) {
      done.push(current);
      continue;
    }
    const cut = cutAfter(words, current);
    todo.push({ first: cut + 1, last: current.last }, { first: current.first, last: cut }); // left half comes off first
  }
  return done;
}

// R4: short segments join the following one, else the previous one, never past 15 s
function mergeShort(words: Word[], spans: Span[]) {
  const isShort = (span: Span) => spanLength(words, span.first, span.last) < MIN_SEC - EPSILON;
  const fits = (first: number, last: number) => spanLength(words, first, last) <= MAX_SEC + EPSILON;
  const merged: Span[] = [];
  for (let index = 0; index < spans.length; index += 1) {
    let current = spans[index]!;
    while (isShort(current) && index + 1 < spans.length && fits(current.first, spans[index + 1]!.last)) {
      index += 1;
      current = { first: current.first, last: spans[index]!.last };
    }
    const previous = merged.at(-1);
    if (isShort(current) && previous && fits(previous.first, current.last)) merged[merged.length - 1] = { first: previous.first, last: current.last };
    else merged.push(current);
  }
  return merged;
}

// SPEC-050: timed words into numbered, roughly sentence-long segments; pure and deterministic (R7)
function segmentWords(words: Word[], language: LanguageCode): Segment[] {
  if (words.length === 0) return [];
  const spans = mergeShort(words, splitAtEnds(words, language).flatMap((span) => splitLong(words, span)));
  return spans.map((span, id) => ({
    id,
    start: words[span.first]!.s,
    end: words[span.last]!.e,
    text: normalizeText(words.slice(span.first, span.last + 1).map((word) => word.w).join(" ")),
    firstWord: span.first,
    lastWord: span.last,
  }));
}

export { MAX_SEC, MIN_SEC, segmentWords };
