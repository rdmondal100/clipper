import { LANGUAGES } from "@shared/languages";
import type { LanguageCode } from "@shared/languages";
import type { Project, Segment } from "@shared/schemas";
import { segmentLine } from "../windows";
import { MAP_EXAMPLES_V1 } from "./examples.v1";
import { MAP_PROMPT_V1, MAP_RETRY_V1, MAP_SCRIPT_REMINDER_V1, MAP_SYSTEM_V1 } from "./map.v1";
import { RANK_PROMPT_V1, RANK_SYSTEM_V1 } from "./rank.v1";

// R5: part of the stage input hash, so a prompt change reruns cached highlights
const PROMPT_VERSION = "map.v1+rank.v1";

type ContentType = NonNullable<Project["settings"]["contentType"]>;

const CONTENT_TYPE_NAMES: Record<ContentType, string> = {
  podcast: "a podcast",
  lecture: "a lecture",
  "religious-talk": "a religious talk",
  tutorial: "a tutorial",
  vlog: "a vlog",
  interview: "an interview",
  gaming: "a gaming live stream",
  other: "",
};

// SPEC-085 R13: what makes a good gaming clip is the streamer's reaction, not the talk
const CONTENT_TYPE_HINTS: Partial<Record<ContentType, string>> = {
  gaming: "Favour big reactions, wins, fails and funny moments.\n",
};

// {{name}} placeholders; an unknown name is a bug in our own templates
function fill(template: string, values: Record<string, string>) {
  return template.replace(/\{\{(\w+)\}\}/g, (_, name: string) => {
    const value = values[name];
    if (value === undefined) throw new Error(`Prompt placeholder {{${name}}} has no value`);
    return value;
  });
}

type MapPromptInput = {
  lang: LanguageCode;
  minSec: number;
  maxSec: number;
  contentType?: ContentType;
  segments: Segment[];
  errors?: string[]; // R6 retry
  scriptReminder?: boolean; // R8 retry
};

function contentTypeLine(contentType: ContentType | undefined) {
  const name = contentType ? CONTENT_TYPE_NAMES[contentType] : "";
  if (!name) return "";
  return `The video is ${name}.\n${(contentType && CONTENT_TYPE_HINTS[contentType]) ?? ""}`;
}

// R4/R5: instructions in English, transcript in its own script
function renderMapPrompt(input: MapPromptInput) {
  const { promptName } = LANGUAGES[input.lang];
  const system = fill(MAP_SYSTEM_V1, {
    minSec: String(input.minSec),
    maxSec: String(input.maxSec),
    contentType: contentTypeLine(input.contentType),
    promptName,
    example: MAP_EXAMPLES_V1[input.lang],
  });
  let prompt = fill(MAP_PROMPT_V1, { segments: input.segments.map(segmentLine).join("\n") });
  if (input.errors && input.errors.length > 0) prompt += fill(MAP_RETRY_V1, { errors: input.errors.map((error) => `- ${error}`).join("\n") });
  if (input.scriptReminder) prompt += fill(MAP_SCRIPT_REMINDER_V1, { promptName });
  return { system, prompt };
}

type RankLine = { index: number; title: string; hook: string; total: number; firstText: string };

// R10: one compact line per candidate
function renderRankPrompt(clipCount: number, lines: RankLine[]) {
  const system = fill(RANK_SYSTEM_V1, { clipCount: String(clipCount) });
  const candidates = lines.map((line) => `${line.index} | ${line.title} | ${line.hook} | ${Math.round(line.total)} | ${line.firstText}`).join("\n");
  return { system, prompt: fill(RANK_PROMPT_V1, { candidates }) };
}

export { PROMPT_VERSION, renderMapPrompt, renderRankPrompt };
export type { MapPromptInput, RankLine };
