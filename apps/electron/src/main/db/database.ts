import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { MIGRATIONS } from "./migrations";

type Database = DatabaseSync;

const MESSAGES = {
  tooNew: (found: number, known: number) =>
    `This Clipper database was made by a newer version of Clipper (schema ${found}, this version knows ${known}). Update Clipper to open it.`,
};

function userVersion(db: Database) {
  const row = db.prepare("PRAGMA user_version").get() as { user_version: number } | undefined;
  return row?.user_version ?? 0;
}

// R1: pending migrations run in order, each in its own transaction with the version bump
function migrate(db: Database, migrations: readonly string[] = MIGRATIONS) {
  const current = userVersion(db);
  if (current > migrations.length) throw new Error(MESSAGES.tooNew(current, migrations.length));
  for (let index = current; index < migrations.length; index += 1) {
    db.exec("BEGIN");
    try {
      db.exec(migrations[index] as string);
      db.exec(`PRAGMA user_version = ${index + 1}`);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
}

// SPEC-120 R1 / ADR-0008: the app's index of projects, jobs and settings; ":memory:" in tests
function openDatabase(path: string, migrations?: readonly string[]): Database {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  try {
    db.exec("PRAGMA foreign_keys = ON");
    if (path !== ":memory:") db.exec("PRAGMA journal_mode = WAL");
    migrate(db, migrations);
  } catch (error) {
    db.close();
    throw error;
  }
  return db;
}

// several statements as one unit; used where a half-done write would leave rows inconsistent
function transaction<T>(db: Database, work: () => T): T {
  db.exec("BEGIN");
  try {
    const result = work();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export { MESSAGES, migrate, openDatabase, transaction, userVersion };
export type { Database };
