// SPEC-180: the two Results tables, as Markdown to paste into the spec.
import { LANGUAGE_CODES } from "@shared/languages";
import type { LanguageCode } from "@shared/languages";
import type { EvalClipRuns } from "@shared/schemas";
import type { RatingScore } from "./ratings";
import type { Metric } from "./score";

// one fixture through one transcriber; errors/total only when the fixture has a reference
type TranscriptResult = {
  language: LanguageCode;
  fixture: string;
  transcriber: string;
  metric: Metric;
  errors?: number;
  total?: number;
  durationSec?: number;
  transcribeSec?: number;
  error?: string;
};

const CLEAN_FIXTURE = "monologue"; // the decision rule's "clean-audio error" (one speaker, studio)
const DASH = "–";

const cell = (text: string) => text.replace(/\|/gu, "\\|").replace(/\r?\n/gu, " ");
const row = (cells: string[]) => `| ${cells.map(cell).join(" | ")} |`;
const percent = (value: number) => `${(value * 100).toFixed(1)}%`;
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

function table(header: string[], rows: string[][]) {
  return [row(header), row(header.map(() => "---")), ...rows.map(row)].join("\n");
}

// groups in language order, then in the order the matrix listed them
function groupBy<T>(items: readonly T[], language: (item: T) => LanguageCode, label: (item: T) => string) {
  const groups = new Map<string, T[]>();
  for (const code of LANGUAGE_CODES) {
    for (const item of items) {
      if (language(item) !== code) continue;
      const key = `${code}\u0000${label(item)}`;
      groups.set(key, [...(groups.get(key) ?? []), item]);
    }
  }
  return [...groups.values()];
}

// errors and seconds are pooled over fixtures, so a longer reference weighs more
function transcriptTable(results: readonly TranscriptResult[]) {
  const rows = groupBy(results, (result) => result.language, (result) => result.transcriber).map((group) => {
    const first = group[0] as TranscriptResult;
    const done = group.filter((result) => result.error === undefined);
    const scored = done.filter((result) => result.errors !== undefined && result.total !== undefined && result.total > 0);
    const total = scored.reduce((sum, result) => sum + (result.total ?? 0), 0);
    const errors = scored.reduce((sum, result) => sum + (result.errors ?? 0), 0);
    const duration = done.reduce((sum, result) => sum + (result.durationSec ?? 0), 0);
    const seconds = done.reduce((sum, result) => sum + (result.transcribeSec ?? 0), 0);

    const notes: string[] = [];
    const clean = scored.find((result) => result.fixture === CLEAN_FIXTURE);
    if (clean) notes.push(`clean ${percent((clean.errors ?? 0) / (clean.total ?? 1))}`);
    if (done.length > 0) notes.push(plural(done.length, "fixture"));
    const unscored = done.filter((result) => !scored.includes(result)).map((result) => result.fixture);
    if (unscored.length > 0) notes.push(`no reference: ${unscored.join(", ")}`);
    const failed = group.filter((result) => result.error !== undefined).map((result) => `${result.fixture} (${result.error})`);
    if (failed.length > 0) notes.push(`failed: ${failed.join(", ")}`);

    return [
      first.language,
      first.transcriber,
      total > 0 ? `${percent(errors / total)} ${first.metric.toUpperCase()}` : DASH,
      duration > 0 ? (seconds / duration).toFixed(2) : DASH,
      notes.join("; "),
    ];
  });
  return table(["Language", "Transcriber", "WER/CER", "RTF", "Notes"], rows);
}

function clipTable(scores: readonly RatingScore[], runs: EvalClipRuns) {
  const rows: string[][] = [];
  for (const language of LANGUAGE_CODES) {
    for (const llm of runs.llms) {
      const score = scores.find((item) => item.language === language && item.llm === llm.label);
      const llmRuns = runs.runs.filter((run) => run.language === language && run.llm === llm.label);
      if (!score && llmRuns.length === 0) continue;
      const notes = [`${score?.ratings ?? 0} ratings of ${score?.clips ?? 0} clips`];
      const failed = llmRuns.filter((run) => run.error !== undefined).map((run) => `${run.fixture} (${run.error})`);
      if (failed.length > 0) notes.push(`failed: ${failed.join(", ")}`);
      rows.push([
        language,
        llm.label,
        score?.wouldPostPct === undefined ? DASH : `${score.wouldPostPct}%`,
        score?.titleAvg === undefined ? DASH : score.titleAvg.toFixed(1),
        llm.languageCheck[language],
        notes.join("; "),
      ]);
    }
  }
  return table(["Language", "LLM", "Would post %", "Title 1–5", "Lang check", "Notes"], rows);
}

export { clipTable, transcriptTable };
export type { TranscriptResult };
