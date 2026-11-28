import type { Job, JobProgress } from "@shared/types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDatabase } from "../db";
import type { Database } from "../db";
import { silentLogger } from "../pipeline/log";
import { insertProject } from "../projects/repo";
import type { StartMessage, ToWorker } from "./protocol";
import { createJobQueue, MESSAGES } from "./queue";
import type { QueueDeps, StartBuild, WorkerHandle } from "./queue";
import { getJob, insertJob } from "./repo";

type FakeWorker = {
  handle: WorkerHandle;
  sent: ToWorker[];
  reply: (message: unknown) => void;
  exit: (code?: number) => void;
  killed: () => boolean;
};

function fakeWorker(): FakeWorker {
  const sent: ToWorker[] = [];
  let onMessage: (message: unknown) => void = () => {};
  let onExit: (code: number | null) => void = () => {};
  let killed = false;
  return {
    handle: {
      send: (message) => sent.push(message),
      kill: () => {
        killed = true;
      },
      onMessage: (listener) => {
        onMessage = listener;
      },
      onExit: (listener) => {
        onExit = listener;
      },
    },
    sent,
    reply: (message) => onMessage(message),
    exit: (code = 1) => onExit(code),
    killed: () => killed,
  };
}

function startMessage(job: Job): StartMessage {
  return {
    type: "start",
    jobId: job.id,
    projectDir: `C:/projects/${job.projectId}`,
    bins: { ffmpeg: "ffmpeg", ffprobe: "ffprobe", whisperCli: "whisper-cli", ytDlp: "yt-dlp" },
    fontsDir: "fonts",
    modelsDir: "models",
    presets: [],
    transcription: { config: { id: "whisper-local", kind: "whisper-local", model: "base" } },
  };
}

let db: Database;
let workers: FakeWorker[];
let changes: Job[];
let progress: JobProgress[];
let busy: boolean[];
let finished: string[];

beforeEach(() => {
  db = openDatabase(":memory:");
  for (const id of ["p1", "p2", "p3"]) insertProject(db, { id, name: id, dir: `C:/projects/${id}`, language: "bn", sourcePath: "C:/v.mp4", createdAt: "2026-11-28T00:00:00.000Z" });
  workers = [];
  changes = [];
  progress = [];
  busy = [];
  finished = [];
});

afterEach(() => {
  vi.useRealTimers();
  db.close();
});

let clock = 0;
function queue(overrides: Partial<QueueDeps> = {}) {
  return createJobQueue({
    db,
    spawnWorker: () => {
      const worker = fakeWorker();
      workers.push(worker);
      return worker.handle;
    },
    buildStart: async (job): Promise<StartBuild> => ({ ok: true, message: startMessage(job) }),
    onChanged: (job) => changes.push(job),
    onProgress: (update) => progress.push(update),
    onBusyChange: (value) => busy.push(value),
    onFinished: (job) => finished.push(`${job.id}:${job.status}`),
    log: silentLogger,
    now: () => new Date(Date.UTC(2026, 10, 28, 0, 0, clock++)),
    ...overrides,
  });
}

async function started(count: number) {
  await vi.waitFor(() => expect(workers).toHaveLength(count));
  return workers[count - 1] as FakeWorker;
}

describe("job queue (SPEC-120)", () => {
  it("runs one job at a time, oldest first, and returns the same job when enqueued twice (R5)", async () => {
    const jobs = queue();
    const first = jobs.enqueue("p1");
    const again = jobs.enqueue("p1");
    const second = jobs.enqueue("p2");
    expect(first.ok && again.ok && first.job.id === again.job.id).toBe(true);

    const worker = await started(1);
    expect(worker.sent[0]).toMatchObject({ type: "start", projectDir: "C:/projects/p1" });
    expect(getJob(db, second.ok ? second.job.id : "")?.status).toBe("queued");

    worker.reply({ type: "result", result: { ok: true, jobId: "x" } });
    const next = await started(2);
    expect(next.sent[0]).toMatchObject({ projectDir: "C:/projects/p2" });
    expect(worker.killed()).toBe(true);
  });

  it("runs a clip re-render job with its clip IDs, and refuses one while the project is busy (SPEC-150)", async () => {
    const builtFor: Job[] = [];
    const jobs = queue({ buildStart: async (job) => (builtFor.push(job), { ok: true, message: startMessage(job) }) });
    const clips = jobs.enqueue("p1", { clipIds: ["c02", "c05"] });
    expect(clips).toMatchObject({ ok: true, job: { kind: "clips", clipIds: ["c02", "c05"] } });
    expect(jobs.enqueue("p1", { clipIds: ["c01"] })).toEqual({ ok: false, message: "This project is already being processed. Re-render when it finishes." });
    const worker = await started(1);
    expect(builtFor[0]).toMatchObject({ kind: "clips", clipIds: ["c02", "c05"] }); // buildStartMessage passes them on
    worker.reply({ type: "result", result: { ok: true, jobId: clips.ok ? clips.job.id : "" } });
    await vi.waitFor(() => expect(getJob(db, clips.ok ? clips.job.id : "")?.status).toBe("done"));
    // a full job afterwards has no clip IDs
    const full = jobs.enqueue("p1");
    expect(full).toMatchObject({ ok: true, job: { kind: "full" } });
    expect(full.ok ? full.job : undefined).not.toHaveProperty("clipIds");
  });

  it("stores and pushes progress and warnings; the result sets the final status (R8)", async () => {
    const jobs = queue();
    const result = jobs.enqueue("p1");
    const id = result.ok ? result.job.id : "";
    const worker = await started(1);
    expect(getJob(db, id)?.status).toBe("running");

    worker.reply({ type: "progress", update: { stage: "transcribe", stageProgress: 0.5, overall: 0.2, note: "chunk 2/4" } });
    worker.reply({ type: "warning", message: "Part 2 of the video gave no usable clips" });
    worker.reply({ type: "warning", message: "Part 2 of the video gave no usable clips" });
    expect(progress).toEqual([{ jobId: id, projectId: "p1", stage: "transcribe", stageProgress: 0.5, overall: 0.2, note: "chunk 2/4" }]);
    expect(getJob(db, id)).toMatchObject({ stage: "transcribe", stageProgress: 0.5, overall: 0.2, note: "chunk 2/4", warnings: ["Part 2 of the video gave no usable clips"] });

    worker.reply({ type: "result", result: { ok: false, jobId: id, stage: "highlights", message: "Ollama isn't running.", sourceMissing: undefined } });
    expect(getJob(db, id)).toMatchObject({ status: "failed", error: { stage: "highlights", message: "Ollama isn't running.", sourceMissing: false } });
    expect(changes.at(-1)?.status).toBe("failed");
    expect(finished).toEqual([`${id}:failed`]);
    await vi.waitFor(() => expect(busy).toEqual([true, false]));
  });

  it("marks a moved source and a finished job", async () => {
    const jobs = queue();
    const a = jobs.enqueue("p1");
    (await started(1)).reply({ type: "result", result: { ok: false, jobId: "x", stage: "ingest", message: "The video was moved or changed.", sourceMissing: true } });
    expect(getJob(db, a.ok ? a.job.id : "")?.error).toEqual({ stage: "ingest", message: "The video was moved or changed.", sourceMissing: true });

    const b = jobs.enqueue("p2");
    (await started(2)).reply({ type: "result", result: { ok: true, jobId: "x" } });
    expect(getJob(db, b.ok ? b.job.id : "")).toMatchObject({ status: "done", overall: 1 });
  });

  it("cancels a queued job at once (R9)", async () => {
    const jobs = queue();
    jobs.enqueue("p1");
    const queued = jobs.enqueue("p2");
    await started(1);
    expect(jobs.cancel(queued.ok ? queued.job.id : "")).toEqual({ ok: true });
    expect(getJob(db, queued.ok ? queued.job.id : "")?.status).toBe("cancelled");
  });

  it("cancels a running job through the worker, and kills it after 5 s without an answer (R9)", async () => {
    const jobs = queue({ stopTimeoutMs: 50 });
    const answered = jobs.enqueue("p1");
    const worker = await started(1);
    jobs.cancel(answered.ok ? answered.job.id : "");
    expect(worker.sent.at(-1)).toEqual({ type: "cancel" });
    worker.reply({ type: "result", result: { ok: false, cancelled: true, jobId: "x" } });
    expect(getJob(db, answered.ok ? answered.job.id : "")?.status).toBe("cancelled");

    const silent = jobs.enqueue("p2");
    const stuck = await started(2);
    jobs.cancel(silent.ok ? silent.job.id : "");
    await vi.waitFor(() => expect(stuck.killed()).toBe(true));
    expect(getJob(db, silent.ok ? silent.job.id : "")?.status).toBe("cancelled");
    expect(jobs.cancel(silent.ok ? silent.job.id : "")).toEqual({ ok: false, message: MESSAGES.finished });
  });

  it("fails a job whose worker exits without a result (R11)", async () => {
    const jobs = queue();
    const result = jobs.enqueue("p1");
    (await started(1)).exit(3);
    expect(getJob(db, result.ok ? result.job.id : "")).toMatchObject({ status: "failed", error: { message: MESSAGES.crashed } });
  });

  it("fails a job at once when the start message can't be built (preflight, R6)", async () => {
    const jobs = queue({ buildStart: async () => ({ ok: false, message: "Add the API key for Anthropic in Settings." }) });
    const result = jobs.enqueue("p1");
    await vi.waitFor(() => expect(getJob(db, result.ok ? result.job.id : "")?.status).toBe("failed"));
    expect(getJob(db, result.ok ? result.job.id : "")?.error?.message).toBe("Add the API key for Anthropic in Settings.");
    expect(workers).toHaveLength(0);
  });

  it("requeues running jobs after a crash and starts them again (R10)", async () => {
    const crashed = insertJob(db, "p1", "2026-11-28T00:00:00.000Z");
    db.prepare("UPDATE jobs SET status = 'running', overall = 0.4 WHERE id = ?").run(crashed.id);
    const jobs = queue();
    jobs.recover();
    const worker = await started(1);
    expect(worker.sent[0]).toMatchObject({ jobId: crashed.id });
    expect(getJob(db, crashed.id)).toMatchObject({ status: "running", overall: 0.4 });
  });

  it("pauses a running job back to queued when the app quits (R10)", async () => {
    const jobs = queue();
    const result = jobs.enqueue("p1");
    const worker = await started(1);
    const paused = jobs.pause();
    expect(worker.sent.at(-1)).toEqual({ type: "cancel" });
    worker.reply({ type: "result", result: { ok: false, cancelled: true, jobId: "x" } });
    await paused;
    expect(getJob(db, result.ok ? result.job.id : "")?.status).toBe("queued");
    expect(finished).toEqual([]); // no "failed" notification for a pause
  });

  it("lists the latest job of every project and knows which projects are busy", async () => {
    const jobs = queue();
    const first = jobs.enqueue("p1");
    (await started(1)).reply({ type: "result", result: { ok: true, jobId: "x" } });
    const second = jobs.enqueue("p1");
    await started(2);
    expect(jobs.list().map((job) => job.id)).toEqual([second.ok ? second.job.id : ""]);
    expect(first.ok && second.ok && first.job.id !== second.job.id).toBe(true);
    expect(jobs.hasActiveJob("p1")).toBe(true);
    expect(jobs.hasActiveJob("p2")).toBe(false);
    expect(jobs.enqueue("nope")).toEqual({ ok: false, message: MESSAGES.noProject });
  });
});
