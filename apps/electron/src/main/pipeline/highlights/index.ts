import { LANGUAGES, truncateGraphemes } from "@shared/languages";
import { CandidatesSchema, LoudnessSchema, MapResponseSchema, RankResponseSchema, SegmentsSchema } from "@shared/schemas";
import type { Segment } from "@shared/schemas";
import type { z } from "zod";
import type { StructuredAI } from "../../ai/types";
import { readJsonFile, writeJsonAtomic } from "../project";
import type { Stage, StageContext } from "../stage";
import { PROMPT_VERSION, renderMapPrompt, renderRankPrompt } from "./prompts";
import { fillerCandidates, manualCandidates, overlaps } from "./fill";
import { applyRankPicks, dedupe, finalize, loudnessStats, scoreCandidate, sortByTotal } from "./rank";
import type { Scored } from "./rank";
import { lacksNativeScript, validateCandidates } from "./validate";
import type { ValidCandidate } from "./validate";
import { buildWindows, estimateTokens, segmentLine, windowBudget } from "./windows";

type HighlightsDeps = { ai?: StructuredAI };

const TEMPERATURE = 0.2; // R12
const MAX_SHRINKS = 2; // Errors: context overflow shrinks a window at most twice
const SHRINK = 0.7;
const RANK_FIRST_TEXT_GRAPHEMES = 80;
const MAP_MAX_OUTPUT_TOKENS = 2048;
const RANK_MAX_OUTPUT_TOKENS = 512;

const MESSAGES = {
  noAi: "Highlights need an LLM. Choose one in Settings (or pass --llm on the command line).",
  noSegments: "The segments are missing or damaged. Run segment again (--force segment).",
  noLoudness: "The ingest results are missing or damaged. Run ingest again (--force ingest).",
  noClips: "No clips found — try a stronger model",
  rankFallback: "The ranking answer couldn't be used, so clips are sorted by score",
  windowInvalid: (n: number) => `Part ${n} of the video gave no usable clips, even after a retry`,
  windowOverflow: (n: number) => `Part ${n} of the video was skipped: it is still too long for the model's context window`,
  windowScript: (n: number, language: string) => `Part ${n}: some titles are not written in ${language}`,
  manualSkipped: (n: number) => `${n} of your timestamps were skipped: outside the video or overlapping another one`,
  filled: (n: number) => `${n} lower-scoring clip(s) were added to reach the number of clips you asked for`,
};

type Usage = { calls: number; inputTokens: number; outputTokens: number };

async function runHighlights(ai: StructuredAI | undefined, ctx: StageContext) {
  const { dir, project, log, signal } = ctx;
  const lang = project.language;
  const { clipCount, minSec, maxSec, contentType } = project.settings;
  const segmentsFile = await readJsonFile(dir.segments, SegmentsSchema, log);
  if (!segmentsFile) throw new Error(MESSAGES.noSegments);
  const allSegments = segmentsFile.segments;
  const loudness = await readJsonFile(dir.loudness, LoudnessSchema, log);
  if (!loudness) throw new Error(MESSAGES.noLoudness);

  const usage: Usage = { calls: 0, inputTokens: 0, outputTokens: 0 };
  const warnings: string[] = [];
  const base = { lang, minSec, maxSec, ...(contentType ? { contentType } : {}) };
  // SPEC-200 R4–R6: the user's own timestamps come first and count toward clipCount
  const manual = manualCandidates(project.settings.manualClips ?? [], allSegments, lang);
  if (manual.skipped > 0) warnings.push(MESSAGES.manualSkipped(manual.skipped));
  const remaining = Math.max(0, clipCount - manual.kept.length);
  if (remaining > 0 && !ai) throw new Error(MESSAGES.noAi);

  // R12: every call goes through here, so usage sums them all
  async function call<T>(request: { system: string; prompt: string }, schema: z.ZodType<T>, maxOutputTokens: number) {
    if (!ai) throw new Error(MESSAGES.noAi);
    usage.calls += 1;
    const result = await ai.generate<T>({ ...request, schema, temperature: TEMPERATURE, maxOutputTokens, signal });
    signal.throwIfAborted();
    if (result.ok) {
      usage.inputTokens += result.usage.inputTokens;
      usage.outputTokens += result.usage.outputTokens;
    }
    return result;
  }

  // R4–R8 and the context-overflow row of Errors, for one window (or a shrunk piece of one)
  async function mapWindow(segments: Segment[], windowIndex: number, budget: number, shrinks: number): Promise<ValidCandidate[]> {
    const number = windowIndex + 1;
    let errors: string[] | undefined;
    let scriptReminder = false;
    let retriedInvalid = false;
    let retriedScript = false;
    let fallback: ValidCandidate[] = []; // what a failed script retry falls back to

    for (;;) {
      const result = await call(renderMapPrompt({ ...base, segments, errors, scriptReminder }), MapResponseSchema, MAP_MAX_OUTPUT_TOKENS);
      if (!result.ok) {
        if (result.kind === "context-overflow") {
          if (shrinks >= MAX_SHRINKS) {
            warnings.push(MESSAGES.windowOverflow(number));
            return fallback;
          }
          // our estimate was too low for this model, so shrink from what was actually sent
          const used = segments.reduce((sum, segment) => sum + estimateTokens(segmentLine(segment), lang) + 1, 0);
          const smaller = Math.max(1, Math.floor(Math.min(budget, used) * SHRINK));
          log.debug(`Window ${number}: context overflow, retrying with a ${smaller}-token budget`);
          const found: ValidCandidate[] = [];
          for (const piece of buildWindows(segments, lang, smaller)) {
            found.push(...(await mapWindow(piece.segments, windowIndex, smaller, shrinks + 1)));
          }
          return found;
        }
        if (result.kind !== "invalid-output") throw new Error(result.message); // unreachable, auth, rate limit: SPEC-110's message says what to do
        if (retriedInvalid) {
          warnings.push(MESSAGES.windowInvalid(number));
          return fallback;
        }
        retriedInvalid = true;
        errors = [`${result.message}. Answer with JSON in exactly the format of the example.`];
        continue;
      }

      const { valid, errors: problems } = validateCandidates({ candidates: result.value.candidates, segments, windowIndex, minSec, maxSec, lang });
      if (problems.length > 0) log.debug(`Window ${number}: dropped ${problems.length} invalid candidate(s)`);
      if (result.value.candidates.length > 0 && valid.length === 0) {
        if (!retriedInvalid) {
          retriedInvalid = true;
          errors = problems;
          continue;
        }
        warnings.push(retriedScript ? MESSAGES.windowScript(number, LANGUAGES[lang].promptName) : MESSAGES.windowInvalid(number));
        return fallback;
      }
      if (valid.some((candidate) => lacksNativeScript(candidate.title, lang))) {
        if (!retriedScript) {
          retriedScript = true;
          scriptReminder = true;
          errors = undefined;
          fallback = valid;
          continue;
        }
        warnings.push(MESSAGES.windowScript(number, LANGUAGES[lang].promptName));
      }
      return valid;
    }
  }

  // R10: one rank call only when there are clearly too many to choose from
  async function rank(pool: Scored[], count: number): Promise<Scored[]> {
    const sorted = sortByTotal(pool);
    if (sorted.length <= 2 * count) return sorted;
    const textOf = new Map(allSegments.map((segment) => [segment.id, segment.text]));
    const lines = sorted.map((candidate, index) => ({
      index,
      title: candidate.title,
      hook: candidate.hook,
      total: candidate.total,
      firstText: truncateGraphemes(textOf.get(candidate.startSegmentId) ?? "", RANK_FIRST_TEXT_GRAPHEMES, lang),
    }));
    const result = await call(renderRankPrompt(count, lines), RankResponseSchema, RANK_MAX_OUTPUT_TOKENS);
    const picked = result.ok ? applyRankPicks(sorted, result.value.picks, count) : undefined;
    if (picked) return picked;
    warnings.push(MESSAGES.rankFallback);
    return sorted;
  }

  const found: ValidCandidate[] = [];
  // SPEC-200 R5: enough user timestamps means no LLM call at all
  if (ai && remaining > 0) {
    // R1: the prompt's own size comes off the window budget
    const empty = renderMapPrompt({ ...base, segments: [] });
    const budget = windowBudget(ai.contextTokens, estimateTokens(empty.system + empty.prompt, lang));
    const windows = buildWindows(allSegments, lang, budget);
    log.info(`Highlights: ${allSegments.length} segments in ${windows.length} window(s), ${budget}-token budget, ${ai.model}`);
    for (const window of windows) {
      found.push(...(await mapWindow(window.segments, window.index, budget, 0)));
      ctx.progress((window.index + 1) / (windows.length + 1));
    }
  }

  const stats = loudnessStats(loudness.dbfs, loudness.windowSec);
  const scored = found.map((candidate) => scoreCandidate(candidate, stats)).filter((candidate) => !manual.kept.some((kept) => overlaps(kept, candidate)));
  const unique = dedupe(scored);
  const picked = remaining > 0 ? (await rank(unique, remaining)).slice(0, remaining) : [];
  // SPEC-200 R2: always deliver the asked-for count — low-score fillers first, then near-duplicates
  const fillers = fillerCandidates({ segments: allSegments, taken: [...manual.kept, ...picked], need: remaining - picked.length, minSec, maxSec, stats, lang });
  const overlapping = sortByTotal(scored.filter((candidate) => !unique.includes(candidate))).slice(0, Math.max(0, remaining - picked.length - fillers.length));
  const extra = fillers.length + overlapping.length;
  if (extra > 0) warnings.push(MESSAGES.filled(extra));
  const candidates = finalize([...manual.kept, ...picked, ...fillers, ...overlapping]);
  if (candidates.length === 0) warnings.push(MESSAGES.noClips);
  // counts only: titles are transcript-derived and stay out of the logs
  log.info(`Highlights: ${manual.kept.length} manual, ${found.length} found, ${unique.length} after removing overlaps, ${picked.length} picked, ${extra} added; ${usage.calls} LLM call(s)`);
  for (const warning of warnings) log.warn(warning);

  await writeJsonAtomic(
    dir.candidates,
    CandidatesSchema.parse({ schemaVersion: 1, promptVersion: PROMPT_VERSION, provider: ai?.id ?? "manual", model: ai?.model ?? "manual", candidates, warnings, usage }),
  );
  ctx.progress(1);
  return { outputs: [dir.candidates] };
}

// SPEC-060: map-reduce clip selection by segment ID (ADR-0003)
function createHighlightsStage(deps: HighlightsDeps): Stage {
  return {
    name: "highlights",
    version: 2, // SPEC-200: guaranteed count, user timestamps
    perClip: false,
    readsSource: false,
    settingsKey: (project) => ({
      language: project.language,
      clipCount: project.settings.clipCount,
      minSec: project.settings.minSec,
      maxSec: project.settings.maxSec,
      contentType: project.settings.contentType ?? null,
      manualClips: project.settings.manualClips ?? null, // SPEC-200
      promptVersion: PROMPT_VERSION, // R5
      provider: deps.ai?.id ?? null,
      model: deps.ai?.model ?? null,
      contextTokens: deps.ai?.contextTokens ?? null, // changes the windows
    }),
    run: (ctx) => runHighlights(deps.ai, ctx),
  };
}

export { createHighlightsStage, MESSAGES };
export type { HighlightsDeps };
