import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Pipeline, PipelineDeps } from "../../src/main/pipeline";
import { silentLogger } from "../../src/main/pipeline/log";
import { projectPaths, writeJsonAtomic } from "../../src/main/pipeline/project";
import { createRunner } from "../../src/main/pipeline/runner";
import type { Stage } from "../../src/main/pipeline/stage";
import { parseMatrix } from "./matrix";
import type { Fixture } from "./matrix";
import { parseCsv, seededRandom } from "./ratings";
import { runClipEval, writeRatingSheets } from "./runClips";

const EXE = process.platform === "win32" ? ".exe" : "";
const TITLES = { bn: "আমার গল্প", en: "My story", hi: "मेरी कहानी" };

let root: string;
let appDir: string;
let binDir: string;
let fixtures: Fixture[];
const transcribedWith: string[] = [];

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "clipper-eval-clips-"));
  appDir = join(root, "app");
  binDir = join(root, "bin");
  await mkdir(join(appDir, "resources", "models"), { recursive: true });
  await mkdir(binDir);
  for (const name of ["ffmpeg", "ffprobe", "whisper-cli"]) await writeFile(join(binDir, `${name}${EXE}`), "");
  await writeFile(join(appDir, "resources", "models", "ggml-medium.bin"), "");
  fixtures = [];
  for (const language of ["bn", "en", "hi"] as const) {
    const video = join(root, `${language}.mp4`);
    await writeFile(video, "not a video");
    fixtures.push({ language, name: "podcast", video });
  }
  transcribedWith.length = 0;
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

// two clips per run; the title names the LLM so the test can tell the runs apart
function fakePipeline(deps: PipelineDeps): Pipeline {
  const stage = (name: Stage["name"], run: Stage["run"], perClip = false): Stage => ({
    name,
    version: 1,
    perClip,
    readsSource: false,
    // like the real stages: transcribe's cache key is the transcriber, highlights' the LLM
    settingsKey: () => (name === "transcribe" ? deps.transcriber.model : name === "highlights" ? (deps.ai?.model ?? null) : null),
    run,
  });
  const stages = [
    stage("ingest", async () => ({ outputs: [] })),
    stage("transcribe", async () => {
      transcribedWith.push(deps.transcriber.model);
      return { outputs: [] };
    }),
    stage("highlights", async () => ({ outputs: [] })),
    stage("snap", async (ctx) => {
      const clip = (id: string) => ({ id, candidateId: "c01", start: 0, end: 30, firstSegment: 0, lastSegment: 1, title: "", hook: "", total: 50, flags: [] });
      const file = projectPaths(ctx.dir.dir).clips;
      await writeJsonAtomic(file, { schemaVersion: 1, clips: [clip("k01"), clip("k02")] });
      return { outputs: [file] };
    }),
    stage(
      "render",
      async (ctx, clipId) => {
        const paths = projectPaths(ctx.dir.dir);
        const id = clipId ?? "";
        await mkdir(join(ctx.dir.dir, "exports"), { recursive: true });
        await writeFile(paths.exportVideo(id, "youtube-shorts"), `video ${deps.ai?.model} ${id}`);
        const title = `${TITLES[ctx.project.language]} ${deps.ai?.model}`;
        const meta = { schemaVersion: 1, clipId: id, language: ctx.project.language, title, hook: "hook", start: 0, end: 30, files: [{ presetId: "youtube-shorts", video: `exports/${id}_youtube-shorts.mp4`, thumbnail: `exports/${id}_youtube-shorts.jpg` }] };
        await writeJsonAtomic(paths.exportMeta(id), meta);
        return { outputs: [paths.exportVideo(id, "youtube-shorts"), paths.exportMeta(id)] };
      },
      true,
    ),
  ];
  return { ...createRunner({ stages, log: deps.log }), stages: stages.map((item) => item.name) };
}

const matrix = parseMatrix({
  clipTranscriber: { args: ["--whisper-model", "medium"] },
  clipArgs: ["--clips", "2"],
  llms: [{ args: ["--llm", "ollama:model-a"], label: "A" }, { args: ["--llm", "ollama:model-b"], label: "B" }],
});

function deps(runsDir: string) {
  return {
    appDir,
    env: { CLIPPER_BIN_DIR: binDir },
    signal: new AbortController().signal,
    log: silentLogger,
    createPipeline: fakePipeline,
    runsDir,
    languageCheck: async () => ({ bn: "pass" as const, en: "pass" as const, hi: "fail" as const }),
  };
}

describe("runClipEval", () => {
  it("makes clips with every LLM for bn, en and hi, transcribing each fixture once", async () => {
    const runsDir = join(root, "runs");
    const { report, clips } = await runClipEval(fixtures, matrix, deps(runsDir));

    expect(transcribedWith).toEqual(["medium", "medium", "medium"]);
    expect(report.runs).toEqual(
      fixtures.flatMap((fixture) => ["A", "B"].map((llm) => ({ language: fixture.language, fixture: "podcast", llm, clips: 2 }))),
    );
    expect(report.llms).toEqual([
      { label: "A", slug: "l1-a", languageCheck: { bn: "pass", en: "pass", hi: "fail" } },
      { label: "B", slug: "l2-b", languageCheck: { bn: "pass", en: "pass", hi: "fail" } },
    ]);
    expect(clips).toHaveLength(12);
    const bnB = clips.find((clip) => clip.language === "bn" && clip.llm === "B" && clip.clipId === "k02");
    expect(bnB?.title).toBe("আমার গল্প model-b");
    expect(await readFile(bnB?.video ?? "", "utf8")).toBe("video model-b k02");
  }, 30_000); // nine pipeline runs

  it("records a fixture that can't be transcribed for every LLM", async () => {
    await rm(join(appDir, "resources", "models", "ggml-medium.bin"));
    const { report, clips } = await runClipEval(fixtures.slice(0, 1), matrix, deps(join(root, "runs")));
    expect(clips).toEqual([]);
    expect(report.runs).toEqual([
      expect.objectContaining({ llm: "A", clips: 0, error: expect.stringContaining("ggml-medium.bin") }),
      expect.objectContaining({ llm: "B", clips: 0, error: expect.stringContaining("ggml-medium.bin") }),
    ]);
  });
});

describe("writeRatingSheets", () => {
  it("copies clips under blind IDs per language and keeps the key apart", async () => {
    const runsDir = join(root, "runs");
    const { clips } = await runClipEval(fixtures, matrix, deps(runsDir));
    const ratingsDir = join(runsDir, "ratings");
    const key = await writeRatingSheets(clips, ratingsDir, seededRandom(5), { fresh: false });

    expect(key.entries).toHaveLength(12);
    for (const language of ["bn", "en", "hi"]) {
      const files = (await readdir(join(ratingsDir, language))).sort();
      expect(files).toEqual([`${language}-001.mp4`, `${language}-002.mp4`, `${language}-003.mp4`, `${language}-004.mp4`, "ratings.csv"]);
    }
    const sheet = parseCsv(await readFile(join(ratingsDir, "hi", "ratings.csv"), "utf8"));
    expect(sheet).toHaveLength(5);
    expect(sheet.slice(1).every((row) => row[3]?.startsWith("मेरी कहानी"))).toBe(true);
    // the copied clip matches what the key says about it
    const entry = key.entries.find((item) => item.id === "hi-003");
    expect(await readFile(join(ratingsDir, "hi", "hi-003.mp4"), "utf8")).toBe(`video ${entry?.llm === "A" ? "model-a" : "model-b"} ${entry?.clipId}`);
  }, 30_000);

  it("refuses to overwrite a filled sheet unless asked to start fresh", async () => {
    const ratingsDir = join(root, "runs", "ratings");
    await mkdir(join(ratingsDir, "bn"), { recursive: true });
    await writeFile(join(ratingsDir, "bn", "ratings-rater2.csv"), "id,would_post\n");
    await expect(writeRatingSheets([], ratingsDir, seededRandom(1), { fresh: false })).rejects.toThrow(/--fresh/);
    await writeRatingSheets([], ratingsDir, seededRandom(1), { fresh: true });
    expect(existsSync(join(ratingsDir, "bn", "ratings-rater2.csv"))).toBe(false);
  });
});
