import { LANGUAGES } from "@shared/languages";
import type { LanguageCode } from "@shared/languages";
import type { Candidate, Clip, Segment, Word } from "@shared/schemas";

const LEAD_SEC = 0.15; // R1
const TAIL_SEC = 0.3; // R2
const WORD_GAP_SEC = 0.02; // R1/R2: never closer than this to a neighbouring word
const PAUSE_DBFS = -40; // R3
const PAUSE_MIN_SEC = 0.25; // R3
const PAUSE_REACH_SEC = 0.8; // R3
const MID_THOUGHT_PENALTY = 3; // R5
const MID_THOUGHT_FLAG = "starts-mid-thought";

type Span = { start: number; end: number };

type SnapInput = {
  words: Word[];
  segments: Segment[];
  pauses: Span[];
  durationSec: number;
  lang: LanguageCode;
  minSec: number;
  maxSec: number;
};

// word times are whisper milliseconds at best; rounding to ms keeps them on the same grid
function round3(value: number) {
  return Math.round(value * 1000) / 1000;
}

function clamp(value: number, low: number, high: number) {
  return Math.min(high, Math.max(low, value));
}

// R3: runs of quiet loudness windows lasting at least PAUSE_MIN_SEC
function findPauses(dbfs: number[], windowSec: number): Span[] {
  const pauses: Span[] = [];
  let from: number | undefined;
  for (let index = 0; index <= dbfs.length; index += 1) {
    const quiet = index < dbfs.length && (dbfs[index] ?? 0) < PAUSE_DBFS;
    if (quiet && from === undefined) from = index;
    if (!quiet && from !== undefined) {
      if ((index - from) * windowSec >= PAUSE_MIN_SEC) pauses.push({ start: from * windowSec, end: index * windowSec });
      from = undefined;
    }
  }
  return pauses;
}

// R3: the middle of the nearest pause's part inside the search zone, or undefined when none touches it
function pauseMiddle(pauses: Span[], zone: Span, edge: number) {
  let best: number | undefined;
  for (const pause of pauses) {
    const start = Math.max(pause.start, zone.start);
    const end = Math.min(pause.end, zone.end);
    if (end <= start) continue;
    const middle = (start + end) / 2;
    if (best === undefined || Math.abs(middle - edge) < Math.abs(best - edge)) best = middle;
  }
  return best;
}

// R1–R3 for the segments first..last (array indices); edges stay in the gaps between words
function snapEdges(input: SnapInput, first: number, last: number): Span {
  const { words, segments, pauses, durationSec } = input;
  const firstIndex = (segments[first] as Segment).firstWord;
  const lastIndex = (segments[last] as Segment).lastWord;
  const firstWord = words[firstIndex] as Word;
  const lastWord = words[lastIndex] as Word;
  const previous = words[firstIndex - 1];
  const next = words[lastIndex + 1];

  // overlapping word times (rare in Whisper output) can make low > high; the clip's own words win
  const startLow = previous ? previous.e + WORD_GAP_SEC : 0;
  const startHigh = firstWord.s;
  let start = Math.max(startLow, firstWord.s - LEAD_SEC);
  const startPause = pauseMiddle(pauses, { start: start - PAUSE_REACH_SEC, end: startHigh }, start);
  if (startPause !== undefined) start = startPause;
  start = Math.min(startHigh, Math.max(startLow, start));

  const endLow = lastWord.e;
  const endHigh = next ? next.s - WORD_GAP_SEC : durationSec;
  let end = Math.min(endHigh, lastWord.e + TAIL_SEC);
  const endPause = pauseMiddle(pauses, { start: endLow, end: end + PAUSE_REACH_SEC }, end);
  if (endPause !== undefined) end = endPause;
  end = Math.max(endLow, Math.min(endHigh, end));

  return { start: round3(clamp(start, 0, durationSec)), end: round3(clamp(end, 0, durationSec)) };
}

type Fitted = Span & { first: number; last: number };

// R4: grow short clips (next segment, or previous at the video's end), trim long ones from the back
function fitLength(input: SnapInput, first: number, last: number): Fitted | undefined {
  const { minSec, maxSec, segments } = input;
  let a = first;
  let b = last;
  let span = snapEdges(input, a, b);
  const length = () => span.end - span.start;

  while (length() < minSec) {
    if (b + 1 < segments.length) b += 1;
    else if (a > 0) a -= 1;
    else return undefined;
    span = snapEdges(input, a, b);
    if (length() > maxSec) return undefined;
  }
  while (length() > maxSec) {
    if (b === a) return undefined;
    b -= 1;
    span = snapEdges(input, a, b);
    if (length() < minSec) return undefined;
  }
  return { ...span, first: a, last: b };
}

// R5: "But," and "কিন্তু" alike; punctuation around the word and case don't matter
function startsMidThought(word: string, lang: LanguageCode) {
  const bare = word.normalize("NFC").replace(/^[\p{P}\p{S}]+|[\p{P}\p{S}]+$/gu, "").toLocaleLowerCase(lang);
  return LANGUAGES[lang].continuationWords.some((continuation) => continuation.toLocaleLowerCase(lang) === bare);
}

type SnapResult = { clips: Clip[]; dropped: string[] };

// SPEC-070: candidates into clips with natural edges, sorted by total (R7)
function snapClips(candidates: Candidate[], input: SnapInput): SnapResult {
  const indexOf = new Map(input.segments.map((segment, index) => [segment.id, index]));
  const clips: Clip[] = [];
  const dropped: string[] = [];

  for (const candidate of candidates) {
    const first = indexOf.get(candidate.startSegmentId);
    const last = indexOf.get(candidate.endSegmentId);
    const fitted = first !== undefined && last !== undefined && first <= last ? fitLength(input, first, last) : undefined;
    if (!fitted) {
      dropped.push(candidate.id);
      continue;
    }
    const opening = input.words[(input.segments[fitted.first] as Segment).firstWord] as Word;
    const midThought = startsMidThought(opening.w, input.lang);
    clips.push({
      id: candidate.id,
      candidateId: candidate.id,
      start: fitted.start,
      end: fitted.end,
      firstSegment: (input.segments[fitted.first] as Segment).id,
      lastSegment: (input.segments[fitted.last] as Segment).id,
      title: candidate.title,
      hook: candidate.hook,
      total: midThought ? Math.max(0, round3(candidate.total - MID_THOUGHT_PENALTY)) : candidate.total,
      flags: midThought ? [MID_THOUGHT_FLAG] : [],
    });
  }

  clips.sort((x, y) => y.total - x.total || x.start - y.start);
  return { clips, dropped };
}

export { findPauses, MID_THOUGHT_FLAG, snapClips, snapEdges, startsMidThought };
export type { SnapInput, SnapResult, Span };
