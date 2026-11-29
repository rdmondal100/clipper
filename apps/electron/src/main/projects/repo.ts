import { LanguageCodeSchema } from "@shared/schemas";
import type { LanguageCode } from "@shared/languages";
import type { Database } from "../db";

// SPEC-120 R2: one row of the projects table, the only code that knows its columns
type ProjectRow = {
  id: string;
  name: string;
  dir: string;
  language: LanguageCode;
  sourcePath: string;
  createdAt: string;
};

type RawProject = { id: string; name: string; dir: string; language: string; source_path: string; created_at: string };

function toProject(raw: RawProject): ProjectRow {
  return {
    id: raw.id,
    name: raw.name,
    dir: raw.dir,
    language: LanguageCodeSchema.parse(raw.language),
    sourcePath: raw.source_path,
    createdAt: raw.created_at,
  };
}

function insertProject(db: Database, row: ProjectRow) {
  db.prepare("INSERT INTO projects (id, name, dir, language, source_path, created_at) VALUES (?, ?, ?, ?, ?, ?)").run(
    row.id,
    row.name,
    row.dir,
    row.language,
    row.sourcePath,
    row.createdAt,
  );
}

function getProjectRow(db: Database, id: string): ProjectRow | undefined {
  const raw = db.prepare("SELECT * FROM projects WHERE id = ?").get(id) as RawProject | undefined;
  return raw ? toProject(raw) : undefined;
}

// newest first, like the Projects page shows them
function listProjectRows(db: Database): ProjectRow[] {
  return (db.prepare("SELECT * FROM projects ORDER BY created_at DESC, id DESC").all() as RawProject[]).map(toProject);
}

// SPEC-155 R21: a project moved to another folder
function updateProjectDir(db: Database, id: string, dir: string) {
  db.prepare("UPDATE projects SET dir = ? WHERE id = ?").run(dir, id);
}

function deleteProjectRow(db: Database, id: string) {
  db.prepare("DELETE FROM projects WHERE id = ?").run(id);
}

export { deleteProjectRow, getProjectRow, insertProject, listProjectRows, updateProjectDir };
export type { ProjectRow };
