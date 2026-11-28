// SPEC-150 R3: edited caption text keeps the timing of the words that didn't change. Pure; shared
// so the review page can preview it and main can save it with the same result.
import { countGraphemes, normalizeText } from "./languages";
import type { LanguageCode } from "./languages";

type TimedWord = { w: string; s: number; e: number };

type Step = { kind: "keep"; old: number; next: number } | { kind: "change"; old: number[]; next: number[] };

const round3 = (value: number) => Math.round(value * 1000) / 1000;

// word-level edit-distance alignment; runs of non-matching words become one "change" step
function align(oldWords: readonly string[], newWords: readonly string[]): Step[] {
  const rows = oldWords.length + 1;
  const cols = newWords.length + 1;
  const cost = Array.from({ length: rows }, (_row, i) => Array.from({ length: cols }, (_col, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i < rows; i += 1) {
    for (let j = 1; j < cols; j += 1) {
      const same = oldWords[i - 1] === newWords[j - 1] ? 0 : 1;
      cost[i]![j] = Math.min(cost[i - 1]![j - 1]! + same, cost[i - 1]![j]! + 1, cost[i]![j - 1]! + 1);
    }
  }
  // walk back, preferring matches, then collect the unmatched stretches between matches
  const pairs: Array<[number, number]> = [];
  let i = oldWords.length;
  let j = newWords.length;
  while (i > 0 && j > 0) {
    if (oldWords[i - 1] === newWords[j - 1] && cost[i]![j] === cost[i - 1]![j - 1]) {
      pairs.unshift([i - 1, j - 1]);
      i -= 1;
      j -= 1;
    } else if (cost[i]![j] === cost[i - 1]![j]! + 1) i -= 1;
    else if (cost[i]![j] === cost[i]![j - 1]! + 1) j -= 1;
    else {
      i -= 1;
      j -= 1;
    }
  }
  const steps: Step[] = [];
  let oldAt = 0;
  let newAt = 0;
  for (const [oldIndex, newIndex] of [...pairs, [oldWords.length, newWords.length] as [number, number]]) {
    const oldGap = Array.from({ length: oldIndex - oldAt }, (_value, k) => oldAt + k);
    const newGap = Array.from({ length: newIndex - newAt }, (_value, k) => newAt + k);
    if (oldGap.length > 0 || newGap.length > 0) steps.push({ kind: "change", old: oldGap, next: newGap });
    if (oldIndex < oldWords.length) steps.push({ kind: "keep", old: oldIndex, next: newIndex });
    oldAt = oldIndex + 1;
    newAt = newIndex + 1;
  }
  return steps;
}

// R3: unchanged words keep their times; a changed stretch shares the time between its unchanged
// neighbours, split by grapheme count; deleted words vanish. Words are whole tokens, never cut
function retimeWords(oldWords: readonly TimedWord[], newText: string, lang: LanguageCode, span: { start: number; end: number }): TimedWord[] {
  const nextTokens = normalizeText(newText).split(" ").filter(Boolean);
  const oldTokens = oldWords.map((word) => normalizeText(word.w));
  const result: TimedWord[] = [];
  const steps = align(oldTokens, nextTokens);
  steps.forEach((step, index) => {
    if (step.kind === "keep") {
      const word = oldWords[step.old] as TimedWord;
      result.push({ w: nextTokens[step.next] as string, s: word.s, e: word.e });
      return;
    }
    if (step.next.length === 0) return; // deleted
    // the stretch's time: what the replaced words had, else the gap between the neighbours
    const replaced = step.old.map((k) => oldWords[k] as TimedWord);
    const before = result[result.length - 1];
    const following = steps.slice(index + 1).find((item) => item.kind === "keep");
    const after = following?.kind === "keep" ? oldWords[following.old] : undefined;
    const from = replaced[0]?.s ?? before?.e ?? span.start;
    const to = replaced[replaced.length - 1]?.e ?? after?.s ?? span.end;
    const weights = step.next.map((k) => Math.max(1, countGraphemes(nextTokens[k] as string, lang)));
    const total = weights.reduce((sum, weight) => sum + weight, 0);
    let at = from;
    step.next.forEach((k, position) => {
      const length = ((to - from) * (weights[position] ?? 1)) / total;
      result.push({ w: nextTokens[k] as string, s: round3(at), e: round3(at + length) });
      at += length;
    });
  });
  return result;
}

export { align, retimeWords };
export type { TimedWord };
