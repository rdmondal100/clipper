import { isSentenceEnd, LANGUAGES, normalizeText } from "@shared/languages";
import type { LanguageCode } from "@shared/languages";
import type { Word } from "@shared/schemas";
import { WINDOW_SEC } from "../ingest/loudness";

type ChunkWords = { words: Word[] }; // one chunk's words on the full timeline, in order
type CleanInput = { chunks: ChunkWords[]; language: LanguageCode; dbfs: number[]; durationSec: number };
type CleanStats = { silent: number; fillers: number; loops: number; replacementChars: number };
type CleanResult = { words: Word[]; warnings: string[]; stats: CleanStats };

const SILENCE_DBFS = -50; // R8
const DRIFT_SEC = 1; // R8: whisper.cpp times a sentence's last word up to ~0.6 s into the pause after it
const MIN_LOOP_WORDS = 3;
const MAX_LOOP_WORDS = 30;
const MAX_LOOP_REPEATS = 3; // more than this in a row is a loop
const FILLER_SEARCH_WORDS = 40; // how far back from a chunk's end a filler phrase may start
const MAX_BORROW_SEC = 0.5; // R9
const REPLACEMENT = "�";

function formatTime(seconds: number) {
  const total = Math.floor(seconds);
  const [h, m, s] = [Math.floor(total / 3600), Math.floor((total % 3600) / 60), total % 60];
  const two = (value: number) => String(value).padStart(2, "0");
  return h > 0 ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
}

// how words compare for loops and fillers: no case, no punctuation
function compareKey(word: string, language: LanguageCode) {
  return word.toLocaleLowerCase(language).replace(/[\p{P}\p{S}]/gu, "");
}

function windowRange(s: number, e: number) {
  const first = Math.max(0, Math.floor(s / WINDOW_SEC));
  return { first, last: Math.max(first, Math.ceil(e / WINDOW_SEC) - 1) };
}

// past the end of the curve there is no audio, so it counts as silent
function isSilent(dbfs: number[], index: number) {
  return (dbfs[index] ?? -Infinity) < SILENCE_DBFS;
}

function entirelySilent(word: Word, dbfs: number[]) {
  const { first, last } = windowRange(word.s - DRIFT_SEC, word.e + DRIFT_SEC);
  for (let index = first; index <= last; index += 1) if (!isSilent(dbfs, index)) return false;
  return true;
}

function mostlySilent(s: number, e: number, dbfs: number[]) {
  const { first, last } = windowRange(s, e);
  let silent = 0;
  for (let index = first; index <= last; index += 1) if (isSilent(dbfs, index)) silent += 1;
  return silent * 2 > last - first + 1;
}

// R6 safety net and R7
function normalizeWords(words: Word[], stats: CleanStats) {
  const out: Word[] = [];
  for (const word of words) {
    stats.replacementChars += word.w.split(REPLACEMENT).length - 1;
    const text = normalizeText(word.w.replaceAll(REPLACEMENT, ""));
    if (text !== "") out.push({ ...word, w: text });
  }
  return out;
}

function matchesAt(keys: string[], at: number, phrase: string[]) {
  return phrase.every((key, offset) => keys[at + offset] === key);
}

// a filler match runs on to the next sentence end, or the end of the chunk
function phraseEnd(words: Word[], from: number, language: LanguageCode) {
  for (let index = from; index < words.length; index += 1) if (isSentenceEnd(words[index]!.w, language)) return index;
  return words.length - 1;
}

// R8: known hallucinations at a chunk's start or end, dropped only when they sit mostly in silence
function dropFillers(chunkWords: Word[], language: LanguageCode, dbfs: number[], stats: CleanStats) {
  const phrases = LANGUAGES[language].hallucinations
    .map((phrase) => phrase.split(/\s+/).map((word) => compareKey(word, language)).filter(Boolean))
    .filter((phrase) => phrase.length > 0);
  let words = chunkWords;

  function dropOne() {
    const keys = words.map((word) => compareKey(word.w, language));
    for (const phrase of phrases) {
      if (!matchesAt(keys, 0, phrase)) continue;
      const end = phraseEnd(words, phrase.length - 1, language);
      if (mostlySilent(words[0]!.s, words[end]!.e, dbfs)) {
        stats.fillers += end + 1;
        words = words.slice(end + 1);
        return true;
      }
    }
    const last = words.length - 1;
    for (let start = Math.max(0, words.length - FILLER_SEARCH_WORDS); start <= last; start += 1) {
      for (const phrase of phrases) {
        if (!matchesAt(keys, start, phrase) || phraseEnd(words, start + phrase.length - 1, language) !== last) continue;
        if (mostlySilent(words[start]!.s, words[last]!.e, dbfs)) {
          stats.fillers += words.length - start;
          words = words.slice(0, start);
          return true;
        }
      }
    }
    return false;
  }

  while (words.length > 0 && dropOne()) {
    // repeated fillers ("Thank you. Thank you.") go one at a time
  }
  return words;
}

function sameRun(keys: string[], a: number, b: number, length: number) {
  for (let offset = 0; offset < length; offset += 1) if (keys[a + offset] !== keys[b + offset]) return false;
  return true;
}

// R8: the same 3–30 word phrase more than 3 times in a row is a Whisper loop; keep it once
function collapseLoops(words: Word[], language: LanguageCode, stats: CleanStats, warnings: string[]) {
  const keys = words.map((word) => compareKey(word.w, language));
  const out: Word[] = [];
  let index = 0;
  while (index < words.length) {
    let jumped = false;
    for (let length = MIN_LOOP_WORDS; length <= MAX_LOOP_WORDS && index + (MAX_LOOP_REPEATS + 1) * length <= words.length; length += 1) {
      let count = 1;
      while (index + (count + 1) * length <= words.length && sameRun(keys, index, index + count * length, length)) count += 1;
      if (count > MAX_LOOP_REPEATS) {
        out.push(...words.slice(index, index + length));
        // the time, not the text: warnings reach the job log (SPEC-020 R9)
        warnings.push(`Removed a phrase repeated ${count} times at ${formatTime(words[index]!.s)} (Whisper sometimes loops).`);
        stats.loops += 1;
        index += count * length;
        jumped = true;
        break;
      }
    }
    if (!jumped) {
      out.push(words[index]!);
      index += 1;
    }
  }
  return out;
}

function clamp(value: number, max: number) {
  return Math.min(max, Math.max(0, value));
}

function round(seconds: number) {
  return Math.round(seconds * 1000) / 1000;
}

// R9: non-decreasing times; a word left with no time borrows up to 0.5 s before the next word
function fixTimes(words: Word[], durationSec: number) {
  const out: Word[] = [];
  let previousEnd = 0;
  words.forEach((word, index) => {
    const s = Math.max(clamp(word.s, durationSec), previousEnd);
    let e = clamp(word.e, durationSec);
    if (e <= s) {
      const next = words[index + 1];
      const nextStart = next === undefined ? durationSec : clamp(next.s, durationSec);
      e = Math.min(nextStart, s + MAX_BORROW_SEC, durationSec);
    }
    const [start, end] = [round(s), round(e)];
    if (end <= start) return;
    out.push({ ...word, s: start, e: end });
    previousEnd = end;
  });
  return out;
}

// R6–R9 on the merged chunks, in this order: normalize, fillers (per chunk), silence, loops, times
function cleanTranscript(input: CleanInput): CleanResult {
  const { language, dbfs, durationSec } = input;
  const stats: CleanStats = { silent: 0, fillers: 0, loops: 0, replacementChars: 0 };
  const warnings: string[] = [];

  const perChunk = input.chunks.map((chunk) => dropFillers(normalizeWords(chunk.words, stats), language, dbfs, stats));
  const audible = perChunk.flat().filter((word) => {
    const silent = entirelySilent(word, dbfs);
    if (silent) stats.silent += 1;
    return !silent;
  });
  const words = fixTimes(collapseLoops(audible, language, stats, warnings), durationSec);
  if (stats.replacementChars > 0) warnings.unshift(`Removed ${stats.replacementChars} unreadable characters from the transcript.`);
  return { words, warnings, stats };
}

export { cleanTranscript, formatTime, SILENCE_DBFS };
export type { CleanInput, CleanResult, CleanStats };
