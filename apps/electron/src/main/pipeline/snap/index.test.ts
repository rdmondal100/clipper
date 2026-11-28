import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ClipsSchema } from "@shared/schemas";
import type { Candidate, Segment, Word } from "@shared/schemas";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { silentLogger } from "../log";
import { createProject, readJsonFile, readManifest, writeJsonAtomic } from "../project";
import type { ProjectPaths } from "../project";
import { createRunner } from "../runner";
import { createSnapStage, MESSAGES } from ".";

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "clipper-snap-"));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const DURATION = 100;

// ten 9.5 s one-word segments, 0.5 s apart
const WORDS: Word[] = Array.from({ length: 10 }, (_, index) => ({ w: index === 3 ? "But" : `word${index}`, s: index * 10, e: index * 10 + 9.5 }));
const SEGMENTS: Segment[] = WORDS.map((word, index) => ({ id: index, start: word.s, end: word.e, text: word.w, firstWord: index, lastWord: index }));

function candidate(id: string, startSegmentId: number, endSegmentId: number, total: number): Candidate {
  const scores = { hook: 7, standalone: 7, payoff: 7, emotion: 7, clarity: 7 };
  const start = (SEGMENTS[startSegmentId] as Segment).start;
  const end = (SEGMENTS[endSegmentId] as Segment).end;
  return { id, startSegmentId, endSegmentId, title: `Title ${id}`, hook: `Hook ${id}`, reason: "", scores, start, end, total, windowIndex: 0 };
}

// a project whose earlier stages have written their outputs; `skip` leaves one out
async function projectWith(candidates: Candidate[], skip?: "transcript" | "segments" | "candidates" | "loudness") {
  const sourcePath = join(root, "source.mp4");
  await writeFile(sourcePath, "not really a video");
  const { paths } = await createProject({
    root: join(root, "projects"),
    sourcePath,
    language: "en",
    settings: { clipCount: 3, minSec: 15, maxSec: 35, presets: ["youtube-shorts"] },
  });
  const files = {
    transcript: { schemaVersion: 1, language: "en", provider: "fake", model: "base", durationSec: DURATION, words: WORDS, scriptCheck: { ok: true }, warnings: [] },
    segments: { schemaVersion: 1, segments: SEGMENTS },
    candidates: { schemaVersion: 1, promptVersion: "v1", provider: "fake", model: "fake", candidates, warnings: [], usage: { calls: 1, inputTokens: 0, outputTokens: 0 } },
    loudness: { schemaVersion: 1, windowSec: 0.5, dbfs: Array<number>(DURATION * 2).fill(-20) },
  };
  for (const [name, content] of Object.entries(files)) {
    if (name !== skip) await writeJsonAtomic(paths[name as keyof typeof files], content);
  }
  return paths;
}

async function snap(paths: ProjectPaths) {
  const runner = createRunner({ stages: [createSnapStage()], log: silentLogger });
  const result = await runner.run(paths.dir, { signal: new AbortController().signal });
  const clips = await readJsonFile(paths.clips, ClipsSchema, silentLogger);
  return { result, clips };
}

describe("snap stage", () => {
  it("writes clips.json with snapped, length-checked, re-sorted clips", async () => {
    const paths = await projectWith([candidate("c01", 3, 4, 80), candidate("c02", 0, 0, 78), candidate("c03", 6, 9, 70)]);
    const { result, clips } = await snap(paths);

    expect(result.ok).toBe(true);
    expect(clips?.clips.map((clip) => [clip.id, clip.firstSegment, clip.lastSegment, clip.start, clip.end, clip.total, clip.flags])).toEqual([
      ["c02", 0, 1, 0, 19.8, 78, []], // too short: grew by one segment
      ["c01", 3, 4, 29.85, 49.8, 77, ["starts-mid-thought"]],
      ["c03", 6, 8, 59.85, 89.8, 70, []], // too long: lost its last segment
    ]);
    expect((await readManifest(paths, silentLogger)).stages.snap?.outputs).toEqual(["stages/clips.json"]);
  });

  it("moves edges onto scene cuts found around them in the proxy (R6, R6b)", async () => {
    const paths = await projectWith([candidate("c01", 3, 4, 80)]);
    const asked: Array<{ video: string; start: number; end: number }> = [];
    const cuts = [29.95, 49.6, 70]; // 0.1 s inside the start, 0.2 s inside the end, and one far away
    const stage = createSnapStage({
      detectCuts: async ({ video, start, end }) => {
        asked.push({ video, start, end });
        return cuts.filter((cut) => cut >= start && cut <= end);
      },
    });
    const result = await createRunner({ stages: [stage], log: silentLogger }).run(paths.dir, { signal: new AbortController().signal });
    expect(result.ok).toBe(true);
    const clip = (await readJsonFile(paths.clips, ClipsSchema, silentLogger))?.clips[0];
    expect([clip?.start, clip?.end]).toEqual([29.95, 49.6]);
    expect(asked).toEqual([
      { video: paths.proxy, start: 26.85, end: 32.85 },
      { video: paths.proxy, start: 46.8, end: 52.8 },
    ]);
  });

  it.each([
    ["transcript", MESSAGES.noTranscript],
    ["segments", MESSAGES.noSegments],
    ["candidates", MESSAGES.noCandidates],
    ["loudness", MESSAGES.noLoudness],
  ] as const)("fails with a clear message when the %s file is missing", async (skip, message) => {
    const paths = await projectWith([candidate("c01", 0, 1, 80)], skip);
    const { result } = await snap(paths);
    expect(result).toMatchObject({ ok: false });
    expect(JSON.stringify(result)).toContain(message);
  });
});
