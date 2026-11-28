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
import { runTranscriptEval } from "./runTranscripts";

const EXE = process.platform === "win32" ? ".exe" : "";
const SPOKEN = { en: "the cat sat on a mat", bn: "আমি ভাত খায়", hi: "मैं घर जा रहा हूँ" };

let root: string;
let appDir: string;
let binDir: string;
let fixtures: Fixture[];

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "clipper-eval-run-"));
  appDir = join(root, "app");
  binDir = join(root, "bin");
  await mkdir(join(appDir, "resources", "models"), { recursive: true });
  await mkdir(binDir);
  // runClip checks the binaries and the model a run reaches before it starts
  for (const name of ["ffmpeg", "ffprobe", "whisper-cli"]) await writeFile(join(binDir, `${name}${EXE}`), "");
  await writeFile(join(appDir, "resources", "models", "ggml-small.bin"), "");
  fixtures = [];
  for (const language of ["en", "bn", "hi"] as const) {
    const video = join(root, `${language}.mp4`);
    await writeFile(video, "not a video");
    fixtures.push({ language, name: "monologue", video });
  }
  const enReference = join(root, "en.reference.txt");
  await writeFile(enReference, "# range 0-10\nThe cat sat on the mat.");
  const bnReference = join(root, "bn.reference.txt");
  await writeFile(bnReference, "আমি ভাত খাই।");
  fixtures[0] = { ...(fixtures[0] as Fixture), reference: enReference };
  fixtures[1] = { ...(fixtures[1] as Fixture), reference: bnReference };
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

// ingest does nothing; transcribe writes the words above, stamped with the transcriber it was given
function fakePipeline(deps: PipelineDeps): Pipeline {
  const stage = (name: "ingest" | "transcribe", run: Stage["run"]): Stage => ({ name, version: 1, perClip: false, readsSource: false, settingsKey: () => null, run });
  const stages = [
    stage("ingest", async () => ({ outputs: [] })),
    stage("transcribe", async (ctx) => {
      const words = SPOKEN[ctx.project.language].split(" ").map((w, index) => ({ w, s: index, e: index + 0.5 }));
      const file = projectPaths(ctx.dir.dir).transcript;
      const transcript = { schemaVersion: 1, language: ctx.project.language, provider: deps.transcriber.id, model: deps.transcriber.model, durationSec: 100, words, scriptCheck: { ok: true }, warnings: [] };
      await writeJsonAtomic(file, transcript);
      return { outputs: [file] };
    }),
  ];
  return { ...createRunner({ stages, log: deps.log }), stages: stages.map((item) => item.name) };
}

function deps(runsDir: string) {
  let clock = 0;
  return {
    appDir,
    env: { CLIPPER_BIN_DIR: binDir },
    signal: new AbortController().signal,
    log: silentLogger,
    createPipeline: fakePipeline,
    runsDir,
    now: () => (clock += 2000), // every transcribe takes "2 s"
  };
}

describe("runTranscriptEval", () => {
  const { transcribers } = parseMatrix({ transcribers: [{ args: ["--whisper-model", "small"] }, { args: ["--whisper-model", "small"], prompt: false }] });

  it("scores and times every fixture for every transcriber in bn, en and hi", async () => {
    const runsDir = join(root, "runs");
    const results = await runTranscriptEval(fixtures, transcribers, deps(runsDir));

    expect(results).toHaveLength(6);
    expect(results[0]).toEqual({ language: "en", fixture: "monologue", transcriber: "--whisper-model small", metric: "wer", durationSec: 100, transcribeSec: 2, errors: 1, total: 6 });
    expect(results.find((result) => result.language === "bn")).toMatchObject({ metric: "cer", errors: 2 }); // খাই → খায়: two code points
    expect(results.find((result) => result.language === "hi")).toEqual({ language: "hi", fixture: "monologue", transcriber: "--whisper-model small", metric: "cer", durationSec: 100, transcribeSec: 2 });

    const kept = join(runsDir, "transcripts", "en", "monologue", "t2-whisper-model-small-no-prompt.transcript.json");
    expect(JSON.parse(await readFile(kept, "utf8")).provider).toBe("whisper-local+no-prompt");
    expect(existsSync(join(runsDir, "transcripts", "en", "monologue", "t1-whisper-model-small.transcript.json"))).toBe(true);
  });

  it("reuses the fixture's project on the next run", async () => {
    const runsDir = join(root, "runs");
    await runTranscriptEval(fixtures.slice(0, 1), transcribers.slice(0, 1), deps(runsDir));
    await runTranscriptEval(fixtures.slice(0, 1), transcribers.slice(0, 1), deps(runsDir));
    expect(await readdir(join(runsDir, "transcripts", "en", "monologue", "project"))).toHaveLength(1);
  });

  it("records a failed run instead of stopping", async () => {
    await rm(join(appDir, "resources", "models", "ggml-small.bin"));
    const results = await runTranscriptEval(fixtures.slice(0, 1), transcribers.slice(0, 1), deps(join(root, "runs")));
    expect(results).toEqual([expect.objectContaining({ fixture: "monologue", error: expect.stringContaining("ggml-small.bin") })]);
  });
});
