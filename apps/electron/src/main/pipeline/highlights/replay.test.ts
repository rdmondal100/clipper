import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Segment } from "@shared/schemas";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createReplayAI } from "../../ai";
import type { StructuredAI } from "../../ai";
import { silentLogger } from "../log";
import { createProject, writeJsonAtomic } from "../project";
import type { ProjectPaths } from "../project";
import { createRunner } from "../runner";
import { createHighlightsStage } from ".";

// SPEC-160 M1 acceptance: --replay-llm gives identical candidates.json across runs
let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "clipper-highlights-replay-"));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const SCORES = { hook: 8, standalone: 7, payoff: 7, emotion: 6, clarity: 8 };

// a model that never answers the same way twice
function driftingAi(alreadyCalled = 0): StructuredAI {
  let calls = alreadyCalled;
  return {
    id: "fake:drift",
    model: "drift-7b",
    contextTokens: 32_000,
    generate: async (request) => {
      calls += 1;
      const start = calls % 5;
      const value = request.schema.parse({
        candidates: [{ startSegmentId: start, endSegmentId: start + 2, title: `Take ${calls}`, hook: `Hook ${calls}`, reason: "Works.", scores: SCORES }],
      });
      return { ok: true, value, usage: { inputTokens: 100 + calls, outputTokens: 10 } };
    },
  };
}

async function project() {
  const sourcePath = join(root, "source.mp4");
  await writeFile(sourcePath, "not really a video");
  const { paths } = await createProject({
    root: join(root, "projects"),
    sourcePath,
    language: "en",
    settings: { clipCount: 3, minSec: 20, maxSec: 60, presets: ["youtube-shorts"] },
  });
  const segments: Segment[] = Array.from({ length: 12 }, (_, id) => ({ id, start: id * 10, end: id * 10 + 10, text: `Sentence ${id} goes on for a while.`, firstWord: id, lastWord: id }));
  await writeJsonAtomic(paths.segments, { schemaVersion: 1, segments });
  await writeJsonAtomic(paths.loudness, { schemaVersion: 1, windowSec: 0.5, dbfs: Array<number>(240).fill(-20) });
  return paths;
}

async function runHighlights(paths: ProjectPaths, ai: StructuredAI) {
  const runner = createRunner({ stages: [createHighlightsStage({ ai })], log: silentLogger });
  const result = await runner.run(paths.dir, { signal: new AbortController().signal, force: ["highlights"] });
  expect(result.ok).toBe(true);
  return readFile(paths.candidates, "utf8");
}

describe("highlights with --replay-llm", () => {
  it("writes byte-identical candidates.json on every replayed run", async () => {
    const paths = await project();
    const recordings = join(root, "recorded");
    const recorded = await runHighlights(paths, await createReplayAI(recordings, driftingAi()));
    const first = await runHighlights(paths, await createReplayAI(recordings));
    const second = await runHighlights(paths, await createReplayAI(recordings));

    expect(first).toBe(recorded);
    expect(second).toBe(first);
    // without the replay folder, the same model gives a different answer
    expect(await runHighlights(paths, driftingAi(1))).not.toBe(first);
  });
});
