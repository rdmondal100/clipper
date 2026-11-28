import type { Candidate, LlmCandidate } from "@shared/schemas";
import type { ValidCandidate } from "./validate";

type Scored = ValidCandidate & { total: number };

const WEIGHTS = { hook: 0.3, standalone: 0.25, payoff: 0.2, emotion: 0.15, clarity: 0.1 } as const;
const MAX_LOUDNESS_BONUS = 5;

function clamp(value: number, low: number, high: number) {
  return Math.min(high, Math.max(low, value));
}

// R7: weighted rubric on 0..100
function rubricTotal(scores: LlmCandidate["scores"]) {
  return 10 * (WEIGHTS.hook * scores.hook + WEIGHTS.standalone * scores.standalone + WEIGHTS.payoff * scores.payoff
    + WEIGHTS.emotion * scores.emotion + WEIGHTS.clarity * scores.clarity);
}

type LoudnessStats = { dbfs: number[]; windowSec: number; mean: number; std: number };

function loudnessStats(dbfs: number[], windowSec: number): LoudnessStats {
  const finite = dbfs.filter(Number.isFinite);
  const mean = finite.reduce((sum, value) => sum + value, 0) / Math.max(1, finite.length);
  const variance = finite.reduce((sum, value) => sum + (value - mean) ** 2, 0) / Math.max(1, finite.length);
  return { dbfs, windowSec, mean, std: Math.sqrt(variance) };
}

// R7: z-score of the clip's mean RMS against the whole video; 1 std louder = +5, clamped to ±5
function loudnessBonus(stats: LoudnessStats, start: number, end: number) {
  if (stats.std === 0) return 0;
  const from = Math.floor(start / stats.windowSec);
  const to = Math.max(from + 1, Math.ceil(end / stats.windowSec));
  const values = stats.dbfs.slice(from, to).filter(Number.isFinite);
  if (values.length === 0) return 0;
  const clipMean = values.reduce((sum, value) => sum + value, 0) / values.length;
  return clamp(((clipMean - stats.mean) / stats.std) * MAX_LOUDNESS_BONUS, -MAX_LOUDNESS_BONUS, MAX_LOUDNESS_BONUS);
}

function scoreCandidate(candidate: ValidCandidate, stats: LoudnessStats | undefined): Scored {
  const bonus = stats ? loudnessBonus(stats, candidate.start, candidate.end) : 0;
  return { ...candidate, total: Math.round(clamp(rubricTotal(candidate.scores) + bonus, 0, 100) * 10) / 10 };
}

function overlapsTooMuch(a: Scored, b: Scored) {
  const overlap = Math.min(a.end, b.end) - Math.max(a.start, b.start);
  const shorter = Math.min(a.end - a.start, b.end - b.start);
  return overlap > 0.5 * shorter;
}

// R9: best first, then drop anything overlapping a kept one by more than half the shorter clip
function dedupe(candidates: Scored[]) {
  const kept: Scored[] = [];
  for (const candidate of sortByTotal(candidates)) {
    if (!kept.some((other) => overlapsTooMuch(candidate, other))) kept.push(candidate);
  }
  return kept;
}

// ties keep time order, so the result is stable across runs
function sortByTotal(candidates: Scored[]) {
  return [...candidates].sort((a, b) => b.total - a.total || a.start - b.start);
}

// R10: indices must be in range and unique; short answers are topped up by total
function applyRankPicks(candidates: Scored[], picks: number[], clipCount: number): Scored[] | undefined {
  if (picks.length === 0) return undefined;
  if (picks.some((pick) => pick >= candidates.length) || new Set(picks).size !== picks.length) return undefined;
  const chosen = picks.slice(0, clipCount).map((pick) => candidates[pick] as Scored);
  const rest = sortByTotal(candidates.filter((candidate) => !chosen.includes(candidate)));
  return [...chosen, ...rest].slice(0, clipCount);
}

// R11: c01, c02, … in final order
function finalize(ranked: Scored[]): Candidate[] {
  const width = Math.max(2, String(ranked.length).length);
  return ranked.map((candidate, index) => ({
    id: `c${String(index + 1).padStart(width, "0")}`,
    startSegmentId: candidate.startSegmentId,
    endSegmentId: candidate.endSegmentId,
    start: candidate.start,
    end: candidate.end,
    title: candidate.title,
    hook: candidate.hook,
    reason: candidate.reason,
    scores: candidate.scores,
    total: candidate.total,
    windowIndex: candidate.windowIndex,
  }));
}

export { applyRankPicks, dedupe, finalize, loudnessBonus, loudnessStats, rubricTotal, scoreCandidate, sortByTotal };
export type { LoudnessStats, Scored };
