import { randomUUID } from "node:crypto";
import { StageNameSchema } from "@shared/schemas";
import type { StageName } from "@shared/schemas";
import type { Job, JobStatus } from "@shared/types";
import { z } from "zod";
import type { Database } from "../db";

const WarningsSchema = z.array(z.string());
const ClipIdsSchema = z.array(z.string().min(1)).min(1);
const StatusSchema = z.enum(["queued", "running", "done", "failed", "cancelled"]);

type RawJob = {
  id: string;
  project_id: string;
  kind: string;
  clip_ids: string | null;
  status: string;
  stage: string | null;
  clip_id: string | null;
  stage_progress: number;
  overall: number;
  note: string | null;
  warnings: string;
  error: string | null;
  error_stage: string | null;
  source_missing: number;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
};

function stageOf(value: string | null): StageName | undefined {
  const parsed = StageNameSchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

function parseClipIds(text: string | null) {
  if (text === null) return undefined;
  try {
    const parsed = ClipIdsSchema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

function parseWarnings(text: string) {
  try {
    const parsed = WarningsSchema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : [];
  } catch {
    return [];
  }
}

// SPEC-120 R2: the one place a jobs row becomes a Job
function toJob(raw: RawJob): Job {
  const stage = stageOf(raw.stage);
  const errorStage = stageOf(raw.error_stage);
  const clipIds = parseClipIds(raw.clip_ids);
  return {
    id: raw.id,
    projectId: raw.project_id,
    kind: clipIds ? "clips" : "full",
    ...(clipIds ? { clipIds } : {}),
    status: StatusSchema.parse(raw.status),
    ...(stage ? { stage } : {}),
    ...(raw.clip_id ? { clipId: raw.clip_id } : {}),
    stageProgress: raw.stage_progress,
    overall: raw.overall,
    ...(raw.note ? { note: raw.note } : {}),
    warnings: parseWarnings(raw.warnings),
    ...(raw.error !== null ? { error: { ...(errorStage ? { stage: errorStage } : {}), message: raw.error, sourceMissing: raw.source_missing === 1 } } : {}),
    createdAt: raw.created_at,
    ...(raw.started_at ? { startedAt: raw.started_at } : {}),
    ...(raw.finished_at ? { finishedAt: raw.finished_at } : {}),
  };
}

// clipIds: a SPEC-150 re-render of just those clips
function insertJob(db: Database, projectId: string, now: string, clipIds?: string[]): Job {
  const id = randomUUID();
  const kind = clipIds ? "clips" : "full";
  db.prepare("INSERT INTO jobs (id, project_id, kind, clip_ids, status, created_at) VALUES (?, ?, ?, ?, 'queued', ?)").run(id, projectId, kind, clipIds ? JSON.stringify(clipIds) : null, now);
  return getJob(db, id) as Job;
}

function getJob(db: Database, id: string): Job | undefined {
  const raw = db.prepare("SELECT * FROM jobs WHERE id = ?").get(id) as RawJob | undefined;
  return raw ? toJob(raw) : undefined;
}

// the queued or running job of a project, if any (R5: at most one)
function activeJobOf(db: Database, projectId: string): Job | undefined {
  const raw = db.prepare("SELECT * FROM jobs WHERE project_id = ? AND status IN ('queued', 'running') ORDER BY created_at LIMIT 1").get(projectId) as RawJob | undefined;
  return raw ? toJob(raw) : undefined;
}

function jobsWithStatus(db: Database, status: JobStatus): Job[] {
  return (db.prepare("SELECT * FROM jobs WHERE status = ? ORDER BY created_at, rowid").all(status) as RawJob[]).map(toJob);
}

// the newest job of every project (the UI shows one status per project)
function latestJobs(db: Database): Job[] {
  const rows = db
    .prepare(
      `SELECT * FROM jobs AS j WHERE rowid = (
         SELECT rowid FROM jobs WHERE project_id = j.project_id ORDER BY created_at DESC, rowid DESC LIMIT 1
       ) ORDER BY created_at DESC`,
    )
    .all() as RawJob[];
  return rows.map(toJob);
}

function markRunning(db: Database, id: string, now: string) {
  db.prepare("UPDATE jobs SET status = 'running', started_at = COALESCE(started_at, ?), error = NULL, error_stage = NULL, source_missing = 0 WHERE id = ?").run(now, id);
}

function updateProgress(db: Database, id: string, progress: { stage: StageName; clipId?: string; stageProgress: number; overall: number; note?: string }) {
  db.prepare("UPDATE jobs SET stage = ?, clip_id = ?, stage_progress = ?, overall = ?, note = ? WHERE id = ?").run(
    progress.stage,
    progress.clipId ?? null,
    progress.stageProgress,
    progress.overall,
    progress.note ?? null,
    id,
  );
}

function appendWarning(db: Database, id: string, warning: string) {
  const job = getJob(db, id);
  if (!job || job.warnings.includes(warning)) return; // the same warning once is enough
  db.prepare("UPDATE jobs SET warnings = ? WHERE id = ?").run(JSON.stringify([...job.warnings, warning]), id);
}

type Finish =
  | { status: "done" }
  | { status: "cancelled" }
  | { status: "failed"; message: string; stage?: StageName; sourceMissing?: boolean };

function finishJob(db: Database, id: string, finish: Finish, now: string) {
  if (finish.status === "failed") {
    db.prepare("UPDATE jobs SET status = 'failed', error = ?, error_stage = ?, source_missing = ?, finished_at = ? WHERE id = ?").run(
      finish.message,
      finish.stage ?? null,
      finish.sourceMissing ? 1 : 0,
      now,
      id,
    );
    return;
  }
  const overall = finish.status === "done" ? ", overall = 1, stage_progress = 1" : "";
  db.prepare(`UPDATE jobs SET status = ?, finished_at = ?${overall} WHERE id = ?`).run(finish.status, now, id);
}

// R10: back in line, keeping its progress so the UI doesn't jump to 0 before the resume
function requeue(db: Database, id: string) {
  db.prepare("UPDATE jobs SET status = 'queued' WHERE id = ?").run(id);
}

export { activeJobOf, appendWarning, finishJob, getJob, insertJob, jobsWithStatus, latestJobs, markRunning, requeue, updateProgress };
export type { Finish };
