import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { StageName } from "@shared/schemas";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Pipeline, PipelineDeps } from "../pipeline";
import { createProject } from "../pipeline/project";
import { createRunner } from "../pipeline/runner";
import type { Stage, StageContext } from "../pipeline/stage";
import { FromWorkerSchema } from "./protocol";
import type { FromWorker, StartMessage } from "./protocol";
import { runJob } from "./runJob";

const KEY = "sk-secret-0123456789";

let root: string;
let projectDir: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "clipper-runjob-"));
  const source = join(root, "talk.mp4");
  await writeFile(source, "not really a video");
  const { paths } = await createProject({
    root: join(root, "projects"),
    sourcePath: source,
    language: "en",
    settings: { clipCount: 3, minSec: 20, maxSec: 60, presets: ["youtube-shorts"] },
  });
  projectDir = paths.dir;
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

function stage(name: StageName, run: (ctx: StageContext) => Promise<void>): Stage {
  return {
    name,
    version: 1,
    perClip: false,
    readsSource: false,
    settingsKey: () => null,
    run: async (ctx) => {
      await run(ctx);
      const file = join(ctx.dir.dir, "stages", `${name}.out`);
      await writeFile(file, "done");
      return { outputs: [file] };
    },
  };
}

function message(): StartMessage {
  return {
    type: "start",
    jobId: "job-1",
    projectDir,
    bins: { ffmpeg: "ffmpeg", ffprobe: "ffprobe", whisperCli: "whisper-cli", ytDlp: "yt-dlp" },
    fontsDir: "fonts",
    modelsDir: "models",
    presets: [],
    llm: { config: { id: "a1", kind: "anthropic", model: "claude-sonnet-5-5", contextTokens: 128000 }, key: KEY },
    transcription: { config: { id: "whisper-local", kind: "whisper-local", model: "base" } },
  };
}

async function run(stages: Stage[], signal = new AbortController().signal) {
  const posted: FromWorker[] = [];
  const seen: { deps?: PipelineDeps } = {};
  const createPipeline = (deps: PipelineDeps): Pipeline => {
    seen.deps = deps;
    return { ...createRunner({ stages, log: deps.log }), stages: stages.map((item) => item.name) };
  };
  await runJob(message(), { post: (item) => posted.push(FromWorkerSchema.parse(item)), signal, createPipeline });
  return { posted, deps: seen.deps };
}

describe("runJob (SPEC-120 R14)", () => {
  it("builds the pipeline like the CLI and posts progress, scrubbed warnings and one result", async () => {
    const { posted, deps } = await run([
      stage("ingest", async (ctx) => {
        ctx.progress(0.5, "half way");
        ctx.log.warn(`The provider said ${KEY} is fine`);
      }),
      stage("transcribe", async () => {}),
    ]);

    expect(deps?.ai?.model).toBe("claude-sonnet-5-5");
    expect(deps?.transcriber.id).toBe("whisper-local");
    expect(posted.filter((item) => item.type === "progress").length).toBeGreaterThan(0);
    expect(posted).toContainEqual({ type: "warning", message: "The provider said *** is fine" });
    expect(posted.filter((item) => item.type === "result")).toEqual([{ type: "result", result: { ok: true, jobId: "job-1" } }]);
    expect(posted.at(-1)?.type).toBe("result");
    expect(JSON.stringify(posted)).not.toContain(KEY);
  });

  it("posts a failed result with the stage and a scrubbed message", async () => {
    const { posted } = await run([
      stage("ingest", async () => {
        throw new Error(`Rejected key ${KEY}`);
      }),
    ]);
    expect(posted.at(-1)).toEqual({ type: "result", result: { ok: false, jobId: "job-1", stage: "ingest", message: "Rejected key ***" } });
  });

  it("posts a cancelled result when the signal aborts", async () => {
    const controller = new AbortController();
    const { posted } = await run(
      [
        stage("ingest", async (ctx) => {
          controller.abort();
          ctx.signal.throwIfAborted();
        }),
      ],
      controller.signal,
    );
    expect(posted.at(-1)).toEqual({ type: "result", result: { ok: false, cancelled: true, jobId: "job-1" } });
  });

  it("turns an unexpected error into a worker failure", async () => {
    const posted: FromWorker[] = [];
    await runJob({ ...message(), projectDir: join(root, "missing") }, {
      post: (item) => posted.push(item),
      signal: new AbortController().signal,
      createPipeline: () => {
        throw new Error(`boom ${KEY}`);
      },
    });
    expect(posted).toEqual([{ type: "result", result: { ok: false, workerError: true, message: "boom ***" } }]);
  });
});
