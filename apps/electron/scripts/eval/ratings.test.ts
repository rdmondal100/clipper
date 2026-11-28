import { describe, expect, it } from "vitest";
import { assignBlindIds, parseCsv, ratingSheetCsv, scoreRatings, seededRandom, toCsv } from "./ratings";
import type { RatedClip } from "./ratings";

function clip(language: RatedClip["language"], llm: string, clipId: string, title = `title ${clipId}`): RatedClip {
  return { language, fixture: "monologue", llm, clipId, title, hook: `hook ${clipId}`, video: `/runs/${llm}/${clipId}.mp4` };
}

const CLIPS: RatedClip[] = [
  clip("bn", "llm-a", "c01", "আমার গল্প, \"শুরু\""),
  clip("bn", "llm-b", "c01", "নতুন শুরু।"),
  clip("bn", "llm-a", "c02"),
  clip("en", "llm-a", "c01", "Why, honestly?"),
  clip("hi", "llm-b", "c01", "मेरी कहानी।"),
];

describe("csv", () => {
  it("round-trips commas, quotes, newlines and Indic text, with a BOM for Excel", () => {
    const rows = [
      ["id", "title"],
      ["bn-001", "আমার গল্প, \"শুরু\""],
      ["hi-001", "पहली\nदूसरी"],
    ];
    const text = toCsv(rows);
    expect(text.startsWith("﻿")).toBe(true);
    expect(parseCsv(text)).toEqual(rows);
  });

  it("reads CRLF files and drops a trailing empty line", () => {
    expect(parseCsv("a,b\r\n1,2\r\n")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
  });
});

describe("assignBlindIds", () => {
  it("numbers clips per language in a shuffled, repeatable order", () => {
    const first = assignBlindIds(CLIPS, seededRandom(7));
    const second = assignBlindIds(CLIPS, seededRandom(7));
    expect(first).toEqual(second);
    expect(first.map((item) => item.id).sort()).toEqual(["bn-001", "bn-002", "bn-003", "en-001", "hi-001"]);
    for (const item of first) expect(item.id.startsWith(item.clip.language)).toBe(true);
    expect(new Set(first.map((item) => item.clip))).toEqual(new Set(CLIPS));
  });
});

describe("ratingSheetCsv", () => {
  it("hides the LLM and leaves the rating columns empty", () => {
    const assigned = assignBlindIds(CLIPS, seededRandom(1)).filter((item) => item.clip.language === "bn");
    const rows = parseCsv(ratingSheetCsv(assigned));
    expect(rows[0]).toEqual(["id", "video", "fixture", "title", "hook", "would_post", "title_1_5", "notes"]);
    expect(rows).toHaveLength(4);
    expect(rows.slice(1).map((row) => row[0])).toEqual(["bn-001", "bn-002", "bn-003"]);
    expect(rows[1]?.[1]).toBe("bn-001.mp4");
    expect(rows.flat().join(" ")).not.toMatch(/llm-/);
    expect(rows.slice(1).every((row) => row[5] === "" && row[6] === "")).toBe(true);
  });
});

describe("scoreRatings", () => {
  const assigned = assignBlindIds(CLIPS, seededRandom(3));
  const key = {
    schemaVersion: 1 as const,
    entries: assigned.map(({ id, clip: item }) => ({ id, language: item.language, fixture: item.fixture, llm: item.llm, clipId: item.clipId })),
  };
  const idOf = (language: string, llm: string, clipId: string) =>
    key.entries.find((entry) => entry.language === language && entry.llm === llm && entry.clipId === clipId)?.id ?? "";

  function sheet(rows: Array<[string, string, string]>) {
    return toCsv([["id", "video", "fixture", "title", "hook", "would_post", "title_1_5", "notes"], ...rows.map(([id, post, title]) => [id, "", "", "", "", post, title, ""])]);
  }

  it("averages would-post and title scores per language and LLM over every rater", () => {
    const rater1 = sheet([
      [idOf("bn", "llm-a", "c01"), "y", "4"],
      [idOf("bn", "llm-a", "c02"), "n", "2"],
      [idOf("bn", "llm-b", "c01"), "Yes", "5"],
    ]);
    const rater2 = sheet([
      [idOf("bn", "llm-a", "c01"), "y", "5"],
      [idOf("bn", "llm-a", "c02"), "", ""], // not rated yet
    ]);
    const { scores, problems } = scoreRatings([{ name: "ratings.csv", text: rater1 }, { name: "ratings-2.csv", text: rater2 }], key);
    expect(problems).toEqual([]);
    expect(scores).toContainEqual({ language: "bn", llm: "llm-a", clips: 2, ratings: 3, wouldPostPct: 67, titleAvg: 3.7 });
    expect(scores).toContainEqual({ language: "bn", llm: "llm-b", clips: 1, ratings: 1, wouldPostPct: 100, titleAvg: 5 });
    expect(scores).toContainEqual({ language: "en", llm: "llm-a", clips: 1, ratings: 0, wouldPostPct: undefined, titleAvg: undefined });
  });

  it("reports bad values and unknown IDs instead of guessing", () => {
    const text = sheet([
      ["xx-999", "y", "3"],
      [idOf("hi", "llm-b", "c01"), "maybe", "7"],
    ]);
    const { problems } = scoreRatings([{ name: "ratings.csv", text }], key);
    expect(problems).toEqual([
      'ratings.csv row 2: unknown id "xx-999"',
      'ratings.csv row 3: would_post must be y or n, got "maybe"',
      'ratings.csv row 3: title_1_5 must be 1–5, got "7"',
    ]);
  });

  it("reports a sheet without the rating columns", () => {
    const { problems } = scoreRatings([{ name: "bad.csv", text: toCsv([["id", "score"]]) }], key);
    expect(problems).toEqual(["bad.csv: missing column id, would_post or title_1_5"]);
  });
});
