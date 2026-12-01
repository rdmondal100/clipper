import { countGraphemes, isSentenceEnd, LANGUAGES } from "@shared/languages";
import type { LanguageCode } from "@shared/languages";
import type { MainSegment, Word } from "@shared/schemas";
import { wordsToEdited } from "@shared/timeMap";

const PAUSE_SEC = 0.4; // R3
const MAX_PAGE_SEC = 2.5; // R3
const HOLD_SEC = 0.4; // how long a page stays up after its last word when nothing follows at once

type PageWord = { text: string; start: number }; // R7: when each word starts, on clip time
type Page = { start: number; end: number; lines: string[]; lineWords?: PageWord[][] };

// R1: the clip's words on clip time; snap keeps edges between words, overlap guards rounding
function clipWords(words: Word[], start: number, end: number): Word[] {
  return words
    .filter((word) => word.e > start && word.s < end)
    .map((word) => ({ ...word, s: Math.max(0, round3(word.s - start)), e: Math.min(round3(end - start), round3(word.e - start)) }));
}

// SPEC-210: the clip's caption words on edited time: the user's own, else the transcript's through the main track
function effectiveWords(clip: { start: number; end: number; words?: Word[]; edits?: { main: MainSegment[] } }, transcriptWords: Word[]): Word[] {
  if (clip.words) return clip.words;
  const main = clip.edits?.main;
  if (main && main.length > 1) return wordsToEdited(main, transcriptWords);
  return clipWords(transcriptWords, clip.start, clip.end);
}

function round3(value: number) {
  return Math.round(value * 1000) / 1000;
}

function lineLength(words: string[], lang: LanguageCode) {
  return countGraphemes(words.join(" "), lang);
}

// R2: a line fits within the limit, or is a single word too long for any line (never split)
function lineFits(words: string[], lang: LanguageCode) {
  return words.length === 1 || lineLength(words, lang) <= LANGUAGES[lang].captionMaxGraphemesPerLine;
}

// R2 + R4: one line when it fits, else the valid two-line break with the closest line lengths
function breakLines(words: string[], lang: LanguageCode): string[][] | undefined {
  if (words.length === 0) return [];
  if (lineFits(words, lang)) return [words];
  let best: { lines: string[][]; difference: number } | undefined;
  for (let split = 1; split < words.length; split += 1) {
    const top = words.slice(0, split);
    const bottom = words.slice(split);
    if (!lineFits(top, lang) || !lineFits(bottom, lang)) continue;
    const difference = Math.abs(lineLength(top, lang) - lineLength(bottom, lang));
    if (!best || difference < best.difference) best = { lines: [top, bottom], difference };
  }
  return best?.lines;
}

// R2–R4: words (already on clip time) into caption pages
function buildPages(words: Word[], lang: LanguageCode, clipDuration: number): Page[] {
  const groups: Word[][] = [];
  let current: Word[] = [];
  for (const word of words) {
    const first = current[0];
    const last = current.at(-1);
    const startNew = first !== undefined && last !== undefined && (
      isSentenceEnd(last.w, lang)
      || round3(word.s - last.e) >= PAUSE_SEC // rounded: 1.4 - 1 is 0.3999… in floating point
      || word.e - first.s > MAX_PAGE_SEC
      || breakLines([...current, word].map((item) => item.w), lang) === undefined
    );
    if (startNew) {
      groups.push(current);
      current = [];
    }
    current.push(word);
  }
  if (current.length > 0) groups.push(current);

  return groups.map((group, index) => {
    const lines = breakLines(group.map((word) => word.w), lang) ?? [group.map((word) => word.w)]; // a lone word always fits
    const start = (group[0] as Word).s;
    const lastEnd = (group.at(-1) as Word).e;
    const nextStart = groups[index + 1]?.[0]?.s ?? clipDuration;
    // stay up until the next page when it follows closely, so captions don't flicker
    const end = round3(Math.max(lastEnd, Math.min(nextStart, lastEnd + HOLD_SEC)));
    // the same words line by line, with their start times, for the word highlight (R7)
    let next = 0;
    const lineWords = lines.map((line) => line.map(() => {
      const word = group[next] as Word;
      next += 1;
      return { text: word.w, start: word.s };
    }));
    return { start, end, lines: lines.map((line) => line.join(" ")), lineWords };
  });
}

export { breakLines, buildPages, clipWords, effectiveWords };
export type { Page, PageWord };
