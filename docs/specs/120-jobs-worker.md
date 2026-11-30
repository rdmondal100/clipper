# SPEC-120: Job queue and worker

| | |
|---|---|
| **Status** | Done |
| **Milestone** | M3 |
| **Depends on** | SPEC-010, SPEC-020, SPEC-110, SPEC-160 (same pipeline wiring), ADR-0005, ADR-0008 |
| **Code** | `src/main/db/` (`database.ts`, `migrations.ts`), `src/main/projects/` (`repo.ts`, `service.ts`), `src/main/jobs/` (`repo.ts`, `queue.ts`, `preflight.ts`, `protocol.ts`, `runJob.ts`, `worker.ts`, `spawn.ts`) |

## Goal

Run pipeline jobs outside the main process, one at a time, surviving crashes and restarts, with
live progress for the UI. The app's main process owns the project list and the job queue in
SQLite; a `utilityProcess` worker runs the same pipeline as the CLI.

## Non-goals

- Re-render jobs for single clips (SPEC-150, M4). The `kind` column exists; only `"full"` is used.
- A `clips` table (M4, when clips can be edited). M3 reads clips from the project folder.
- Two jobs at once, or a separate worker pool. One job at a time (R5).
- Rebuilding the database by scanning project folders (later; ADR-0005 says it's possible).
- Relinking a moved source video (M4).

## Inputs and outputs

### Database (`<userData>/clipper.db`, ADR-0008)

```sql
projects(id TEXT PRIMARY KEY, name TEXT NOT NULL, dir TEXT NOT NULL UNIQUE, language TEXT NOT NULL,
         source_path TEXT NOT NULL, created_at TEXT NOT NULL)
jobs(id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
     kind TEXT NOT NULL, status TEXT NOT NULL, stage TEXT, clip_id TEXT, stage_progress REAL NOT NULL,
     overall REAL NOT NULL, note TEXT, warnings TEXT NOT NULL, error TEXT, source_missing INTEGER NOT NULL,
     created_at TEXT NOT NULL, started_at TEXT, finished_at TEXT)
settings(key TEXT PRIMARY KEY, value TEXT NOT NULL)   -- SPEC-155
```

`warnings` is a JSON array of strings. Times are ISO strings. `PRAGMA foreign_keys = ON`,
`journal_mode = WAL`, `user_version` = number of migrations run.

### Shared types (`src/shared/types.ts`)

```ts
type JobStatus = "queued" | "running" | "done" | "failed" | "cancelled";
type Job = { id; projectId; kind: "full"; status: JobStatus; stage?: StageName; clipId?: string;
  stageProgress: number; overall: number; note?: string; warnings: string[];
  error?: { stage?: StageName; message: string; sourceMissing: boolean };
  createdAt; startedAt?; finishedAt? };
type JobProgress = { jobId; projectId; stage: StageName; clipId?: string; stageProgress: number; overall: number; note?: string };
```

### Worker messages (`src/main/jobs/protocol.ts`, parsed with Zod on both sides)

Main → worker:

```ts
{ type: "start", jobId, projectDir, bins: Bins, fontsDir, modelsDir, presets: Preset[],
  llm?: { config: LlmProviderConfig; key?: string },
  transcription: { config: TranscriptionProviderConfig; key?: string } }
{ type: "cancel" }
```

Worker → main:

```ts
{ type: "progress", update: ProgressUpdate }        // runner updates, already ≤ 4/s (SPEC-020 R8)
{ type: "warning", message: string }                // pipeline warnings, shown in the UI
{ type: "result", result: RunResult }               // exactly once, then the worker exits
```

## Rules

**Database**

- R1. `openDatabase(path)` opens (or creates) the file, sets the pragmas and runs pending
  migrations in order inside a transaction. A database from a newer app version (higher
  `user_version` than we know) is refused with a clear message, not modified.
- R2. Repositories (`projects/repo.ts`, `jobs/repo.ts`) are the only code with SQL. They take the
  database as a parameter. Rows become typed objects in one function per table; the `warnings`
  column is parsed with Zod.

**Projects (main side of SPEC-010)**

- R3. `createProjectRecord` calls the pipeline's `createProject` (folder, `project.json`,
  manifest) under the projects root from settings (SPEC-155), then inserts the row. If the insert
  fails, the new folder is removed. The project name defaults to the video's file name without its
  extension.
- R4. `deleteProject` moves the project folder to the Recycle Bin (`shell.trashItem`, injected)
  and deletes the row (its jobs go with it). It refuses while the project has a running job. The
  source video is never touched (SPEC-010).

**Queue**

- R5. One job runs at a time. `enqueue(projectId)` adds a `queued` `"full"` job unless the project
  already has a queued or running job (then that job is returned). The next job to start is the
  oldest `queued` one.
- R6. Before a job starts, main builds the start message: the project's language picks the
  transcription setup, the active LLM is added, keys come from the key store (SPEC-110 R5). If
  `preflight` (R12) finds a problem, the job fails at once with that message and never reaches the
  worker.
- R7. Each job gets a fresh worker (`utilityProcess.fork(workerPath())`), so a crash in one job
  can't leak into the next. The worker exits after sending `result`.
- R8. Status changes: `queued → running → done | failed | cancelled`. Every change and every
  progress update is written to the database and pushed to listeners (`onChanged(job)`,
  `onProgress(progress)`; SPEC-130 sends them to the renderer as `job:changed` and
  `job:progress`). Warnings are appended to the job as they arrive.
- R9. `cancel(jobId)`: a queued job becomes `cancelled` at once. A running job gets `{ type:
  "cancel" }`; the runner stops its child processes (SPEC-020 R5) and the worker answers with a
  cancelled result. If no result arrives within 5 s the worker is killed. Either way the job
  becomes `cancelled`.
- R10. **Crash and quit recovery:** on startup, jobs still `running` become `queued` again and
  the queue starts. The runner skips stages whose outputs are recorded (SPEC-020), so the job
  resumes from the last finished stage. `pause()` (used when the user quits mid-job, SPEC-140)
  stops the worker like cancel does but puts the job back to `queued`, not `cancelled`, and stops
  the queue so nothing new starts while the app quits.
- R11. If the worker exits without sending a result (crash, out of memory), the job becomes
  `failed` with "The background worker stopped unexpectedly." Retrying is a new `enqueue`, which
  resumes from the manifest. No automatic restart: a crash that repeats would loop.
- R12. `preflight(language)` returns every problem that would stop a job before it starts, each
  with a message that says what to do: ffmpeg/ffprobe missing; no active LLM; the active LLM is a
  cloud kind without a key; the language's transcription is local and whisper-cli or the model
  file `ggml-<model>.bin` is missing; the language's transcription is cloud and has no key. It is
  pure (file checks and key status injected), so tests run without Electron. The LLM checks are
  skipped when the project's own timestamps already reach `clipCount` (SPEC-200 R5).
- R13. While a job runs, main holds `powerSaveBlocker.start("prevent-app-suspension")` and
  releases it when no job runs. When a job ends and the window isn't focused, a Windows
  notification says "Clips are ready" or "Making clips failed", with the project name.

**Worker**

- R14. `runJob(message, { post, signal })` (in `runJob.ts`, no Electron imports) builds the
  transcriber, the `StructuredAI` (when an LLM is given) and the pipeline exactly like the CLI
  (SPEC-160 R1) and runs it on `projectDir` with the job's id, so the job log is
  `logs/job-<jobId>.log` (SPEC-020). The pipeline's logger forwards `warn` and `error` lines as
  `warning` messages and scrubs keys (SPEC-110 R6).
- R15. `worker.ts` is only glue: it reads `process.parentPort` messages, starts `runJob` once,
  aborts its signal on `cancel`, and exits after the result is posted. Unexpected errors are
  posted as a failed result with the error's message.

## Language notes

The project language decides which transcription setup the job uses (SPEC-155 keeps one per
language). Nothing else in the queue depends on the language.

## Errors

| What | User sees | Retried? |
|---|---|---|
| Preflight problem | Job failed with the preflight message (e.g. "Add a key for Anthropic in Settings") | No: fix the setting, then Retry |
| A stage fails | Job failed with the stage and the runner's message | Retry resumes from the manifest |
| Source moved/changed | Job failed, `sourceMissing: true`, "The video was moved or changed." | After the file is back |
| Worker crash | "The background worker stopped unexpectedly." | Retry resumes |
| Database from a newer app | Startup error dialog; app quits without touching the file | No |

## Acceptance criteria

- [x] Migrations run once on a new database and are skipped on an up-to-date one; a newer
      database is refused (`database.test.ts`).
- [x] Creating a project writes the folder and the row; a failed insert removes the folder
      (`projects/service.test.ts`).
- [x] Deleting a project trashes the folder and removes the row with its jobs; refused while a job
      runs.
- [x] One job at a time; enqueueing twice for a project returns the same job (`queue.test.ts`).
- [x] Progress, warnings and status changes are stored and pushed; the result sets the final
      status, error stage and message.
- [x] Cancel of a queued job is immediate; cancel of a running job sends `cancel` and kills the
      worker after 5 s without an answer.
- [x] After a simulated crash (a `running` row at startup) the job is queued and started again.
- [x] A worker that exits without a result fails the job with the crash message.
- [x] Preflight reports each missing piece, per language (`preflight.test.ts`, bn/en/hi).
- [x] `runJob` runs the real pipeline with fake stages' dependencies and posts progress, warnings
      and one result; cancel gives a cancelled result (`runJob.test.ts`).
- [x] Manual: kill the app (Task Manager) during transcribe, reopen: the job continues and the
      log says the earlier stages were skipped.

## Test plan

Vitest in Node, no Electron: `node:sqlite` with `:memory:` databases; a fake worker handle
(`send`, `kill`, `onMessage`, `onExit`) drives the queue; `runJob` gets a pipeline built from fake
stages through an injected `createPipeline`. `spawn.ts`, `worker.ts` and the Electron glue
(`powerSaveBlocker`, `Notification`, `shell.trashItem`) are thin and checked by the manual test
and SPEC-140's end-to-end check.

## Implementation notes

- Code: `db/database.ts` (open, pragmas, migrations, `transaction`), `db/migrations.ts`,
  `projects/repo.ts` + `projects/service.ts`, `jobs/repo.ts`, `jobs/queue.ts` (the state machine),
  `jobs/preflight.ts`, `jobs/start.ts` (preflight + start message), `jobs/runJob.ts` (the worker's
  logic), `jobs/protocol.ts` (Zod), `jobs/worker.ts` + `jobs/spawn.ts` (glue), `jobs/index.ts`
  (`createAppJobs`: power save blocker and notifications). `settings/resolve.ts` (defaults, active
  LLM, transcription per language) is shared with SPEC-155.
- No new dependency: `node:sqlite` (ADR-0008). Nothing in `db/`, `projects/` or the queue imports
  Electron, so it all runs under Vitest with `:memory:` databases.
- The `jobs` table has `error_stage` next to `error` (the stage a failure happened in), so a
  failed job shows the stage without parsing the message.
- Queue details: `pump()` re-reads the job after building the start message, so a cancel that
  lands while preflight runs wins. A worker that answers `done` after a cancel or pause keeps
  `done` (the work is finished). The same warning text is stored once per job.
- `pause()` also sets a `stopped` flag: without it, the requeued job started again at once (a test
  caught this).
- The worker waits 200 ms after posting the result before `process.exit`, so the message isn't
  lost; main also kills it once the result arrives. `spawn.ts` buffers messages until the process
  has spawned.
- `runJob` forwards only `warn` lines as warnings: the runner logs a failure as `error` and the
  result carries it, so forwarding errors would show it twice. Info and debug stay in the job log.
- Failed-result messages and warnings are scrubbed of both keys (LLM and transcription) before they
  leave the worker.
- When a job is started despite preflight problems, they are joined into one failure message
  (the UI lists them before that, via `job:preflight`).
- `worker.js` is about 2 MB (the AI SDKs are bundled into it).
