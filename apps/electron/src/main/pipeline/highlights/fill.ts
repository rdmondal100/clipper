import { normalizeText, truncateGraphemes } from "@shared/languages";
import type { LanguageCode } from "@shared/languages";
import type { Segment } from "@shared/schemas";
import type { ManualClip } from "@shared/timestamps";
import { scoreCandidate } from "./rank";
import type { LoudnessStats, Scored } from "./rank";
import { MAX_HOOK_GRAPHEMES, MAX_TITLE_GRAPHEMES } from "./validate";

const LOW_SCORES = { hook: 1, standalone: 1, payoff: 1, emotion: 1, clarity: 1 };
const HIGH_SCORES = { hook: 10, standalone: 10, payoff: 10, emotion: 10, clarity: 10 };
const FILLER_REASON = "Added to reach the requested number of clips";
const MANUAL_REASON = "Timestamp given by the user";

function overlaps(a: { start: number; end: number }, b: { start: number; end: number }) {
  return Math.min(a.end, b.end) > Math.max(a.start, b.start);
}

// R3: transcript words stand in for a title, grapheme-safe so conjuncts stay whole
function textOf(run: Segment[], max: number, lang: LanguageCode) {
  return truncateGraphemes(normalizeText(run.map((segment) => segment.text).join(" ")), max, lang);
}

function candidateFor(run: Segment[], lang: LanguageCode, extra: { title?: string; reason: string; scores: Scored["scores"] }) {
  const first = run[0] as Segment;
  const last = run[run.length - 1] as Segment;
  const words = textOf(run, MAX_HOOK_GRAPHEMES, lang);
  return {
    startSegmentId: first.id,
    endSegmentId: last.id,
    start: first.start,
    end: last.end,
    title: extra.title ? truncateGraphemes(normalizeText(extra.title), MAX_TITLE_GRAPHEMES, lang) : textOf(run, MAX_TITLE_GRAPHEMES, lang),
    hook: words,
    reason: extra.reason,
    scores: extra.scores,
    windowIndex: 0,
  };
}

// R4, R6: user ranges snap outward to whole segments and always win
function manualCandidates(manual: ManualClip[], segments: Segment[], lang: LanguageCode) {
  const kept: Scored[] = [];
  let skipped = 0;
  for (const range of manual) {
    // edges never snap into a segment an earlier range took, so back-to-back ranges both survive
    const run = segments.filter((segment) => overlaps(segment, range) && !kept.some((other) => overlaps(other, segment)));
    const contiguous = run.every((segment, index) => index === 0 || segment.id === (run[index - 1] as Segment).id + 1);
    if (run.length === 0 || !contiguous) {
      skipped += 1;
      continue;
    }
    kept.push({ ...candidateFor(run, lang, { reason: MANUAL_REASON, scores: HIGH_SCORES, ...(range.title ? { title: range.title } : {}) }), total: 100 });
  }
  return { kept, skipped };
}

// R2: low-score windows from segments no clip uses yet, loudest first
function fillerCandidates(input: {
  segments: Segment[];
  taken: { start: number; end: number }[];
  need: number;
  minSec: number;
  maxSec: number;
  stats: LoudnessStats | undefined;
  lang: LanguageCode;
}) {
  const { segments, taken, need, minSec, maxSec, stats, lang } = input;
  if (need <= 0) return [];
  const target = (minSec + maxSec) / 2;
  const windows: Scored[] = [];
  let index = 0;
  while (index < segments.length) {
    const run: Segment[] = [];
    let next = index;
    while (next < segments.length) {
      const segment = segments[next] as Segment;
      if (taken.some((clip) => overlaps(clip, segment))) break;
      const start = run[0]?.start ?? segment.start;
      if (segment.end - start > maxSec) break;
      run.push(segment);
      next += 1;
      if (segment.end - start >= target) break;
    }
    const first = run[0];
    const last = run[run.length - 1];
    if (first && last && last.end - first.start >= minSec) {
      windows.push(scoreCandidate(candidateFor(run, lang, { reason: FILLER_REASON, scores: LOW_SCORES }), stats));
      index = next;
    } else {
      index += 1;
    }
  }
  return windows.sort((a, b) => b.total - a.total || a.start - b.start).slice(0, need);
}

export { FILLER_REASON, fillerCandidates, manualCandidates, overlaps };
