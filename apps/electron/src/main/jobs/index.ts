// SPEC-120: the job queue in SQLite + one utilityProcess worker per job. queue.ts, repo.ts,
// preflight.ts, start.ts and runJob.ts hold the logic (no Electron, tested); this file only adds the
// Electron parts: spawning the worker, keeping the PC awake and the "clips are ready" notification.
import { existsSync } from "node:fs";
import { Notification, powerSaveBlocker } from "electron";
import { ProjectSchema } from "@shared/schemas";
import type { Job, JobProgress } from "@shared/types";
import type { Database } from "../db";
import type { Logger } from "../pipeline/log";
import { projectPaths, readJsonFile } from "../pipeline/project";
import type { ProjectRow } from "../projects/repo";
import { createJobQueue } from "./queue";
import { spawnWorker } from "./spawn";
import { buildStartMessage } from "./start";
import type { StartDeps } from "./start";

type AppJobsDeps = Omit<StartDeps, "exists"> & {
  db: Database;
  workerPath: string;
  log: Logger;
  onChanged: (job: Job) => void;
  onProgress: (progress: JobProgress) => void;
  isWindowFocused: () => boolean;
};

const NOTICES = {
  done: { title: "Clips are ready", body: (name: string) => `${name}: your clips are ready to review.` },
  failed: { title: "Making clips failed", body: (name: string) => `${name}: open Clipper to see what went wrong.` },
};

function createAppJobs(deps: AppJobsDeps) {
  let blocker: number | undefined;

  // R13: keep the PC from sleeping while a job runs
  function onBusyChange(busy: boolean) {
    if (busy && blocker === undefined) blocker = powerSaveBlocker.start("prevent-app-suspension");
    if (!busy && blocker !== undefined) {
      powerSaveBlocker.stop(blocker);
      blocker = undefined;
    }
  }

  // R13: tell the user when they're looking at something else
  function onFinished(job: Job, project: ProjectRow) {
    if (deps.isWindowFocused() || !Notification.isSupported()) return;
    const notice = job.status === "done" ? NOTICES.done : job.status === "failed" ? NOTICES.failed : undefined;
    if (notice) new Notification({ title: notice.title, body: notice.body(project.name) }).show();
  }

  return createJobQueue({
    db: deps.db,
    spawnWorker: () => spawnWorker(deps.workerPath),
    buildStart: (job, project) =>
      buildStartMessage(job, project, {
        ...deps,
        exists: existsSync,
        projectSettings: async (dir) => (await readJsonFile(projectPaths(dir).project, ProjectSchema, deps.log))?.settings,
      }),
    onChanged: deps.onChanged,
    onProgress: deps.onProgress,
    onBusyChange,
    onFinished,
    log: deps.log,
  });
}

export { createAppJobs };
export { preflight } from "./preflight";
export type { JobQueue } from "./queue";
