// SPEC-180: transcript accuracy against a hand-corrected reference. Pure: no files, no processes.
import { LANGUAGES, normalizeText } from "@shared/languages";
import type { LanguageCode } from "@shared/languages";
import type { Word } from "@shared/schemas";

type Metric = (typeof LANGUAGES)[LanguageCode]["evalMetric"];
type ErrorRate = { metric: Metric; errors: number; total: number; rate: number };
type Range = { start: number; end: number };
type Reference = Range & { text: string };

const DEFAULT_RANGE: Range = { start: 0, end: 120 };
const RANGE_HEADER = /^#\s*range\s+(\S+)\s*-\s*(\S+)\s*$/iu;

// NFC, Latin lowercased, punctuation and symbols (। ॥ too) dropped; ZWJ/ZWNJ are format chars and stay.
// Apostrophes vanish rather than split, so "it's" stays one word
function normalizeForScoring(text: string, lang: LanguageCode) {
  const lowered = text.normalize("NFC").toLocaleLowerCase(lang);
  return normalizeText(lowered.replace(/['’]/gu, "").replace(/[\p{P}\p{S}]/gu, " "));
}

// Levenshtein over any tokens, two rows so a 2-minute Bangla reference stays small
function editDistance(a: readonly string[], b: readonly string[]) {
  let previous = Array.from({ length: b.length + 1 }, (_value, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= b.length; j += 1) {
      const substitute = (previous[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1);
      current.push(Math.min(substitute, (previous[j] ?? 0) + 1, (current[j - 1] ?? 0) + 1));
    }
    previous = current;
  }
  return previous[b.length] ?? 0;
}

// WER splits on spaces; CER drops them, since Indic spacing varies between transcribers
function tokens(text: string, metric: Metric, lang: LanguageCode) {
  const normalized = normalizeForScoring(text, lang);
  if (metric === "wer") return normalized === "" ? [] : normalized.split(" ");
  return Array.from(normalized.replace(/ /gu, ""));
}

function errorRate(reference: string, hypothesis: string, lang: LanguageCode): ErrorRate {
  const metric = LANGUAGES[lang].evalMetric;
  const ref = tokens(reference, metric, lang);
  const hyp = tokens(hypothesis, metric, lang);
  const errors = editDistance(ref, hyp);
  return { metric, errors, total: ref.length, rate: ref.length === 0 ? (hyp.length === 0 ? 0 : 1) : errors / ref.length };
}

// "90", "1:30" or "1:30.5" → seconds
function parseTime(value: string) {
  const match = /^(?:(\d+):)?(\d+(?:\.\d+)?)$/u.exec(value);
  if (!match) return Number.NaN;
  return Number(match[1] ?? 0) * 60 + Number(match[2]);
}

// optional first line "# range 0:30-2:30"; without it the reference covers 0:00–2:00
function parseReference(content: string): Reference {
  const lines = content.replace(/^﻿/u, "").split(/\r?\n/u);
  const header = RANGE_HEADER.exec(lines[0]?.trim() ?? "");
  if (!header) return { ...DEFAULT_RANGE, text: lines.join("\n").trim() };
  const start = parseTime(header[1] ?? "");
  const end = parseTime(header[2] ?? "");
  if (!(start >= 0 && end > start)) throw new Error(`Bad reference range "${lines[0]}": use "# range 0:30-2:30".`);
  return { start, end, text: lines.slice(1).join("\n").trim() };
}

// the transcript words the reference covers: those whose midpoint falls inside [start, end)
function wordsInRange(words: readonly Word[], range: Range) {
  return words
    .filter((word) => {
      const middle = (word.s + word.e) / 2;
      return middle >= range.start && middle < range.end;
    })
    .map((word) => word.w)
    .join(" ");
}

export { editDistance, errorRate, normalizeForScoring, parseReference, wordsInRange };
export type { ErrorRate, Metric, Range, Reference };
