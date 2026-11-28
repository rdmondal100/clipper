// SPEC-180: blind rating sheets for clips ("Would you post this?") and their scores. Pure: no files.
import { LANGUAGE_CODES } from "@shared/languages";
import type { LanguageCode } from "@shared/languages";
import type { EvalRatingKey } from "@shared/schemas";

type RatedClip = { language: LanguageCode; fixture: string; llm: string; clipId: string; title: string; hook: string; video: string };
type Assigned = { id: string; clip: RatedClip };
type RatingScore = { language: LanguageCode; llm: string; clips: number; ratings: number; wouldPostPct?: number; titleAvg?: number };

const SHEET_HEADER = ["id", "video", "fixture", "title", "hook", "would_post", "title_1_5", "notes"];
const YES = ["y", "yes"];
const NO = ["n", "no"];

// mulberry32: a seed in the key makes the shuffle repeatable
function seededRandom(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle<T>(items: readonly T[], random: () => number) {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [copy[i], copy[j]] = [copy[j] as T, copy[i] as T];
  }
  return copy;
}

// "bn-001"…: numbered per language in shuffled order, so neither the order nor the ID hints at the LLM
function assignBlindIds(clips: readonly RatedClip[], random: () => number): Assigned[] {
  return LANGUAGE_CODES.flatMap((language) =>
    shuffle(
      clips.filter((item) => item.language === language),
      random,
    ).map((item, index) => ({ id: `${language}-${String(index + 1).padStart(3, "0")}`, clip: item })),
  );
}

function csvField(value: string) {
  return /[",\r\n]/u.test(value) ? `"${value.replace(/"/gu, '""')}"` : value;
}

// the BOM makes Excel read UTF-8, otherwise Bangla and Hindi turn into mojibake
function toCsv(rows: readonly (readonly string[])[]) {
  return `﻿${rows.map((row) => row.map(csvField).join(",")).join("\r\n")}\r\n`;
}

// RFC 4180: quoted fields may hold commas, quotes ("") and line breaks
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const input = text.replace(/^﻿/u, "");
  for (let i = 0; i < input.length; i += 1) {
    const char = input[i];
    if (quoted) {
      if (char === '"' && input[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"') quoted = true;
    else if (char === ",") {
      row.push(field);
      field = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && input[i + 1] === "\n") i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += char;
  }
  if (field !== "" || row.length > 0) rows.push([...row, field]);
  return rows;
}

function ratingSheetCsv(assigned: readonly Assigned[]) {
  const rows = [...assigned]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map(({ id, clip }) => [id, `${id}.mp4`, clip.fixture, clip.title, clip.hook, "", "", ""]);
  return toCsv([SHEET_HEADER, ...rows]);
}

const round = (value: number, places: number) => Math.round(value * 10 ** places) / 10 ** places;

// every copy a rater filled counts; blanks are "not rated yet", anything else odd is a problem to fix
function scoreRatings(sheets: ReadonlyArray<{ name: string; text: string }>, key: EvalRatingKey) {
  const byId = new Map(key.entries.map((entry) => [entry.id, entry]));
  const posts = new Map<string, boolean[]>();
  const titles = new Map<string, number[]>();
  const problems: string[] = [];

  for (const sheet of sheets) {
    const [header = [], ...rows] = parseCsv(sheet.text);
    const column = (name: string) => header.indexOf(name);
    const [idCol, postCol, titleCol] = [column("id"), column("would_post"), column("title_1_5")];
    if (idCol < 0 || postCol < 0 || titleCol < 0) {
      problems.push(`${sheet.name}: missing column id, would_post or title_1_5`);
      continue;
    }
    rows.forEach((row, index) => {
      const where = `${sheet.name} row ${index + 2}`;
      const id = (row[idCol] ?? "").trim();
      const post = (row[postCol] ?? "").trim().toLowerCase();
      const title = (row[titleCol] ?? "").trim();
      if (id === "" && post === "" && title === "") return;
      if (!byId.has(id)) {
        problems.push(`${where}: unknown id "${id}"`);
        return;
      }
      if (YES.includes(post) || NO.includes(post)) posts.set(id, [...(posts.get(id) ?? []), YES.includes(post)]);
      else if (post !== "") problems.push(`${where}: would_post must be y or n, got "${row[postCol]}"`);
      if (/^[1-5]$/u.test(title)) titles.set(id, [...(titles.get(id) ?? []), Number(title)]);
      else if (title !== "") problems.push(`${where}: title_1_5 must be 1–5, got "${title}"`);
    });
  }

  const groups = new Map<string, RatingScore & { yes: number; titleSum: number; titleCount: number }>();
  for (const entry of key.entries) {
    const groupKey = `${entry.language}\u0000${entry.llm}`;
    const group = groups.get(groupKey) ?? { language: entry.language, llm: entry.llm, clips: 0, ratings: 0, yes: 0, titleSum: 0, titleCount: 0 };
    const entryPosts = posts.get(entry.id) ?? [];
    const entryTitles = titles.get(entry.id) ?? [];
    group.clips += 1;
    group.ratings += entryPosts.length;
    group.yes += entryPosts.filter(Boolean).length;
    group.titleSum += entryTitles.reduce((sum, value) => sum + value, 0);
    group.titleCount += entryTitles.length;
    groups.set(groupKey, group);
  }

  const scores: RatingScore[] = [...groups.values()]
    .sort((a, b) => LANGUAGE_CODES.indexOf(a.language) - LANGUAGE_CODES.indexOf(b.language) || a.llm.localeCompare(b.llm))
    .map(({ language, llm, clips, ratings, yes, titleSum, titleCount }) => ({
      language,
      llm,
      clips,
      ratings,
      wouldPostPct: ratings === 0 ? undefined : Math.round((yes / ratings) * 100),
      titleAvg: titleCount === 0 ? undefined : round(titleSum / titleCount, 1),
    }));
  return { scores, problems };
}

export { assignBlindIds, parseCsv, ratingSheetCsv, scoreRatings, seededRandom, toCsv };
export type { Assigned, RatedClip, RatingScore };
