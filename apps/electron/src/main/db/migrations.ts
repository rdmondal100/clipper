// SPEC-120 / ADR-0008: append only. Each step runs once; PRAGMA user_version counts the steps run
const MIGRATIONS: readonly string[] = [
  `
  CREATE TABLE projects (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    dir TEXT NOT NULL UNIQUE,
    language TEXT NOT NULL,
    source_path TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE jobs (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    status TEXT NOT NULL,
    stage TEXT,
    clip_id TEXT,
    stage_progress REAL NOT NULL DEFAULT 0,
    overall REAL NOT NULL DEFAULT 0,
    note TEXT,
    warnings TEXT NOT NULL DEFAULT '[]',
    error TEXT,
    error_stage TEXT,
    source_missing INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    started_at TEXT,
    finished_at TEXT
  );
  CREATE INDEX jobs_by_project ON jobs(project_id, created_at);
  CREATE INDEX jobs_by_status ON jobs(status, created_at);
  CREATE TABLE settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  `,
  // SPEC-150: a "clips" job re-renders only these clips (JSON array); NULL = the whole project
  `ALTER TABLE jobs ADD COLUMN clip_ids TEXT;`,
];

export { MIGRATIONS };
