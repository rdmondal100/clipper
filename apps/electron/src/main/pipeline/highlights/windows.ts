import { LANGUAGES } from "@shared/languages";
import type { LanguageCode } from "@shared/languages";
import type { Segment } from "@shared/schemas";

type Window = { index: number; segments: Segment[]; estimatedTokens: number };

const MAX_WINDOW_TOKENS = 6000; // R1: small local models lose focus past this
const OVERLAP_SEC = 60; // R2
const MIN_BUDGET_TOKENS = 300; // a tiny context still gets a few segments per call

// R1: chars / charsPerToken, counted in code points so Bangla/Hindi aren't over-counted by surrogates
function estimateTokens(text: string, lang: LanguageCode) {
  return Math.ceil([...text].length / LANGUAGES[lang].charsPerToken);
}

// R3: one line per segment, with its duration so the model can judge clip length
function segmentLine(segment: Segment) {
  return `[${segment.id}] (${(segment.end - segment.start).toFixed(1)}s) ${segment.text}`;
}

// R1: the transcript's share of a call, after the prompt's own instructions and example
function windowBudget(contextTokens: number, promptTokens: number) {
  return Math.max(MIN_BUDGET_TOKENS, Math.floor(Math.min(contextTokens * 0.5, MAX_WINDOW_TOKENS) - promptTokens));
}

// R1/R2: greedy fill up to the budget; the next window restarts ~60 s before this one ended
function buildWindows(segments: Segment[], lang: LanguageCode, budget: number, overlapSec = OVERLAP_SEC): Window[] {
  const windows: Window[] = [];
  let start = 0;
  while (start < segments.length) {
    let end = start;
    let tokens = 0;
    while (end < segments.length) {
      const cost = estimateTokens(segmentLine(segments[end] as Segment), lang) + 1; // + newline
      if (end > start && tokens + cost > budget) break; // a single over-budget segment still goes alone
      tokens += cost;
      end += 1;
    }
    windows.push({ index: windows.length, segments: segments.slice(start, end), estimatedTokens: tokens });
    if (end >= segments.length) break;
    const lastEnd = (segments[end - 1] as Segment).end;
    let next = end;
    // step back while still inside the overlap, but never past half the window, so short windows still advance
    const floor = start + Math.ceil((end - start) / 2);
    while (next - 1 >= floor && lastEnd - (segments[next - 1] as Segment).start <= overlapSec) next -= 1;
    start = next;
  }
  return windows;
}

export { buildWindows, estimateTokens, MAX_WINDOW_TOKENS, OVERLAP_SEC, segmentLine, windowBudget };
export type { Window };
