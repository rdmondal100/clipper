import type { Job, JobProgress, Result } from "@shared/types";
import type { Database } from "../db";
import type { Logger } from "../pipeline/log";
import { getProjectRow } from "../projects/repo";
import type { ProjectRow } from "../projects/repo";
import { FromWorkerSchema } from "./protocol";
import type { StartMessage, ToWorker, WorkerResult } from "./protocol";
import { activeJobOf, appendWarning, finishJob, getJob, insertJob, jobsWithStatus, latestJobs, markRunning, requeue, updateProgress } from "./repo";
import type { Finish } from "./repo";

// what the queue needs from a worker process; spawn.ts wraps utilityProcess, tests pass a fake
type WorkerHandle = {
  send: (message: ToWorker) => void;
  kill: () => void;
  onMessage: (listener: (message: unknown) => void) => void;
  onExit: (listener: (code: number | null) => void) => void;
};

type StartBuild = { ok: true; message: StartMessage } | { ok: false; message: string };

type QueueDeps = {
  db: Database;
  spawnWorker: () => WorkerHandle;
  buildStart: (job: Job, project: ProjectRow) => Promise<StartBuild>; // runs preflight (R6)
  onChanged: (job: Job) => void;
  onProgress: (progress: JobProgress) => void;
  onBusyChange?: (busy: boolean) => void; // R13: power save blocker
  onFinished?: (job: Job, project: ProjectRow) => void; // R13: notification
  log: Logger;
  now?: () => Date;
  stopTimeoutMs?: number;
};

const MESSAGES = {
  crashed: "The background worker stopped unexpectedly. Retry continues where it stopped.",
  notFound: "This job no longer exists.",
  finished: "This job has already finished.",
  noProject: "This project no longer exists.",
  busy: "This project is already being processed. Re-render when it finishes.",
};

const STOP_TIMEOUT_MS = 5000; // R9

type Current = {
  jobId: string;
  handle: WorkerHandle;
  stopping?: "cancel" | "pause";
  timer?: ReturnType<typeof setTimeout>;
  settled: boolean;
  onSettled: (() => void)[];
};

// R11: the runner's result (or the worker's own failure) as the job's final state
function finishFor(result: WorkerResult): Finish {
  if (result.ok) return { status: "done" };
  if ("workerError" in result) return { status: "failed", message: result.message };
  if (result.cancelled) return { status: "cancelled" };
  return { status: "failed", message: result.message, stage: result.stage, ...(result.sourceMissing ? { sourceMissing: true } : {}) };
}

// SPEC-120: one job at a time in a fresh worker, every change stored and pushed
function createJobQueue(deps: QueueDeps) {
  const { db, log } = deps;
  const now = () => (deps.now ?? (() => new Date()))().toISOString();
  const stopTimeoutMs = deps.stopTimeoutMs ?? STOP_TIMEOUT_MS;
  let current: Current | undefined;
  let starting = false;
  let busy = false;
  let stopped = false; // set when the app quits: nothing new starts

  function changed(id: string) {
    const job = getJob(db, id);
    if (job) deps.onChanged(job);
    return job;
  }

  function setBusy(value: boolean) {
    if (busy === value) return;
    busy = value;
    deps.onBusyChange?.(value);
  }

  function settle(run: Current, finish: Finish | "requeue") {
    if (run.settled) return;
    run.settled = true;
    if (run.timer) clearTimeout(run.timer);
    if (finish === "requeue") requeue(db, run.jobId);
    else finishJob(db, run.jobId, finish, now());
    const job = changed(run.jobId);
    run.handle.kill(); // the worker exits by itself too; this makes sure
    current = undefined;
    if (job && finish !== "requeue") {
      const project = getProjectRow(db, job.projectId);
      if (project) deps.onFinished?.(job, project);
    }
    for (const listener of run.onSettled) listener();
    void pump();
  }

  function handleMessage(run: Current, raw: unknown) {
    const parsed = FromWorkerSchema.safeParse(raw);
    if (!parsed.success) {
      log.warn("Ignoring a message from the worker that doesn't match the protocol");
      return;
    }
    const message = parsed.data;
    if (run.settled) return;
    if (message.type === "progress") {
      const job = getJob(db, run.jobId);
      if (!job) return;
      updateProgress(db, run.jobId, message.update);
      deps.onProgress({ jobId: run.jobId, projectId: job.projectId, ...message.update });
      return;
    }
    if (message.type === "warning") {
      appendWarning(db, run.jobId, message.message);
      changed(run.jobId);
      return;
    }
    const finish = finishFor(message.result);
    // R10: a paused job that didn't get to finish goes back in line
    if (run.stopping === "pause" && finish.status !== "done") settle(run, "requeue");
    else if (run.stopping === "cancel" && finish.status !== "done") settle(run, { status: "cancelled" });
    else settle(run, finish);
  }

  function handleExit(run: Current) {
    if (run.settled) return;
    if (run.stopping === "pause") settle(run, "requeue");
    else if (run.stopping === "cancel") settle(run, { status: "cancelled" });
    else settle(run, { status: "failed", message: MESSAGES.crashed }); // R11
  }

  // R5: the oldest queued job, once nothing runs
  async function pump(): Promise<void> {
    if (current || starting || stopped) return;
    const next = jobsWithStatus(db, "queued")[0];
    if (!next) {
      setBusy(false);
      return;
    }
    starting = true;
    try {
      const project = getProjectRow(db, next.projectId);
      const build: StartBuild = project ? await deps.buildStart(next, project) : { ok: false, message: MESSAGES.noProject };
      // cancelled while the start message was being built
      if (getJob(db, next.id)?.status !== "queued") return;
      if (!build.ok) {
        finishJob(db, next.id, { status: "failed", message: build.message }, now());
        changed(next.id);
        return;
      }
      markRunning(db, next.id, now());
      setBusy(true);
      const handle = deps.spawnWorker();
      const run: Current = { jobId: next.id, handle, settled: false, onSettled: [] };
      current = run;
      handle.onMessage((message) => handleMessage(run, message));
      handle.onExit(() => handleExit(run));
      changed(next.id);
      handle.send(build.message);
    } catch (error) {
      log.error("Couldn't start a job", error);
      finishJob(db, next.id, { status: "failed", message: error instanceof Error ? error.message : String(error) }, now());
      changed(next.id);
    } finally {
      starting = false;
      if (!current) void pump();
    }
  }

  // R9 / R10: ask the worker to stop; kill it if it doesn't answer in time
  function stop(run: Current, how: "cancel" | "pause") {
    run.stopping = how;
    run.handle.send({ type: "cancel" });
    run.timer ??= setTimeout(() => {
      run.handle.kill();
      handleExit(run);
    }, stopTimeoutMs);
  }

  return {
    // R5: one queued or running job per project
    // SPEC-150: clipIds re-renders only those clips; it waits for nothing, so a busy project says so
    enqueue(projectId: string, options: { clipIds?: string[] } = {}): Result<{ job: Job }> {
      if (!getProjectRow(db, projectId)) return { ok: false, message: MESSAGES.noProject };
      const active = activeJobOf(db, projectId);
      if (active && options.clipIds) return { ok: false, message: MESSAGES.busy };
      if (active) return { ok: true, job: active };
      const job = insertJob(db, projectId, now(), options.clipIds);
      deps.onChanged(job);
      void pump();
      return { ok: true, job };
    },

    cancel(jobId: string): Result {
      const job = getJob(db, jobId);
      if (!job) return { ok: false, message: MESSAGES.notFound };
      if (job.status === "queued") {
        finishJob(db, jobId, { status: "cancelled" }, now());
        changed(jobId);
        return { ok: true };
      }
      if (job.status === "running" && current?.jobId === jobId) {
        stop(current, "cancel");
        return { ok: true };
      }
      return { ok: false, message: MESSAGES.finished };
    },

    // R10: quitting mid-job; stops the queue and resolves once the worker has stopped
    pause(): Promise<void> {
      stopped = true;
      const run = current;
      if (!run) return Promise.resolve();
      return new Promise((resolve) => {
        run.onSettled.push(resolve);
        stop(run, "pause");
      });
    },

    // R10: after a crash or a quit, running jobs go back in line and the queue starts
    recover() {
      for (const job of jobsWithStatus(db, "running")) requeue(db, job.id);
      void pump();
    },

    list: () => latestJobs(db),
    hasActiveJob: (projectId: string) => activeJobOf(db, projectId) !== undefined,
    isBusy: () => current !== undefined,
  };
}

type JobQueue = ReturnType<typeof createJobQueue>;

export { createJobQueue, MESSAGES };
export type { JobQueue, QueueDeps, StartBuild, WorkerHandle };
