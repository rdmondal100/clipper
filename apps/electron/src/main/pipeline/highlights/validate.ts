import { LANGUAGES, normalizeText, scriptShares, truncateGraphemes } from "@shared/languages";
import type { LanguageCode } from "@shared/languages";
import type { LlmCandidate, Segment } from "@shared/schemas";

const MAX_TITLE_GRAPHEMES = 60;
const MAX_HOOK_GRAPHEMES = 120;
const SCORE_KEYS = ["hook", "standalone", "payoff", "emotion", "clarity"] as const;

type ValidCandidate = LlmCandidate & { start: number; end: number; windowIndex: number };

type ValidateInput = {
  candidates: LlmCandidate[];
  segments: Segment[]; // this window's segments only
  windowIndex: number;
  minSec: number;
  maxSec: number;
  lang: LanguageCode;
};

// R6: drop what's broken, explain why (the retry sends the errors back), tidy what's fixable
function validateCandidates(input: ValidateInput) {
  const byId = new Map(input.segments.map((segment) => [segment.id, segment]));
  const low = input.minSec * 0.8;
  const high = input.maxSec * 1.2;
  const valid: ValidCandidate[] = [];
  const errors: string[] = [];

  input.candidates.forEach((candidate, position) => {
    const label = `Clip ${position + 1} (${candidate.startSegmentId}-${candidate.endSegmentId})`;
    const first = byId.get(candidate.startSegmentId);
    const last = byId.get(candidate.endSegmentId);
    if (!first || !last) {
      const missing = first ? candidate.endSegmentId : candidate.startSegmentId;
      errors.push(`${label}: segment ${missing} is not in this transcript part`);
      return;
    }
    if (first.start > last.end || candidate.startSegmentId > candidate.endSegmentId) {
      errors.push(`${label}: startSegmentId comes after endSegmentId`);
      return;
    }
    const duration = last.end - first.start;
    if (duration < low || duration > high) {
      errors.push(`${label}: lasts ${duration.toFixed(1)} s, it must be ${input.minSec}-${input.maxSec} s`);
      return;
    }
    const badScore = SCORE_KEYS.find((key) => !Number.isInteger(candidate.scores[key]) || candidate.scores[key] < 1 || candidate.scores[key] > 10);
    if (badScore) {
      errors.push(`${label}: score "${badScore}" must be a whole number from 1 to 10`);
      return;
    }
    const title = truncateGraphemes(normalizeText(candidate.title), MAX_TITLE_GRAPHEMES, input.lang);
    const hook = truncateGraphemes(normalizeText(candidate.hook), MAX_HOOK_GRAPHEMES, input.lang);
    if (!title || !hook) {
      errors.push(`${label}: title and hook must not be empty`);
      return;
    }
    valid.push({
      ...candidate,
      title,
      hook,
      reason: normalizeText(candidate.reason),
      start: first.start,
      end: last.end,
      windowIndex: input.windowIndex,
    });
  });

  return { valid, errors };
}

// R8: a bn/hi title with no native letters at all means the model answered in English
function lacksNativeScript(text: string, lang: LanguageCode) {
  if (lang === "en") return false;
  return scriptShares(text)[LANGUAGES[lang].script] === 0;
}

export { lacksNativeScript, MAX_HOOK_GRAPHEMES, MAX_TITLE_GRAPHEMES, validateCandidates };
export type { ValidateInput, ValidCandidate };
