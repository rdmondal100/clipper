// SPEC-150 R2: trimmed edges snap to word boundaries, like SPEC-070 R1/R2. Pure; the review page
// uses it while dragging and main checks every saved edit with it.

type TimedWord = { w: string; s: number; e: number };
type TrimResult = { ok: true; start: number; end: number } | { ok: false; reason: "too-short" | "too-long"; start: number; end: number };

const LEAD_SEC = 0.15;
const TAIL_SEC = 0.3;
const GAP_SEC = 0.02;

const round3 = (value: number) => Math.round(value * 1000) / 1000;

// the word whose start (or end) is nearest `t`
function nearestWord(words: readonly TimedWord[], t: number, edge: "start" | "end") {
  let best = 0;
  words.forEach((word, index) => {
    const at = edge === "start" ? word.s : word.e;
    const bestAt = edge === "start" ? (words[best] as TimedWord).s : (words[best] as TimedWord).e;
    if (Math.abs(at - t) < Math.abs(bestAt - t)) best = index;
  });
  return best;
}

// a start just before word i: 0.15 s of air, but never inside the previous word
function startBefore(words: readonly TimedWord[], index: number) {
  const word = words[index] as TimedWord;
  const previous = words[index - 1];
  return round3(Math.max(previous ? previous.e + GAP_SEC : 0, word.s - LEAD_SEC, 0));
}

// an end just after word i: 0.3 s of air, but never inside the next word
function endAfter(words: readonly TimedWord[], index: number, durationSec: number) {
  const word = words[index] as TimedWord;
  const next = words[index + 1];
  return round3(Math.min(next ? next.s - GAP_SEC : durationSec, word.e + TAIL_SEC, durationSec));
}

// R2: the dragged edge snaps to a word; the other edge stays. Out of [minSec, maxSec] → not ok,
// with the nearest edge that would be allowed so the handle can stop there
function snapTrim(
  words: readonly TimedWord[],
  current: { start: number; end: number },
  drag: { edge: "start" | "end"; t: number },
  limits: { minSec: number; maxSec: number; durationSec: number },
): TrimResult {
  if (words.length === 0) return { ok: true, ...current };
  let { start, end } = current;
  if (drag.edge === "start") start = startBefore(words, nearestWord(words, drag.t, "start"));
  else end = endAfter(words, nearestWord(words, drag.t, "end"), limits.durationSec);
  const length = end - start;
  if (length < limits.minSec - 1e-6) return { ok: false, reason: "too-short", ...current };
  if (length > limits.maxSec + 1e-6) return { ok: false, reason: "too-long", ...current };
  return { ok: true, start, end };
}

export { endAfter, nearestWord, snapTrim, startBefore };
export type { TimedWord, TrimResult };
