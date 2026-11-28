import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MESSAGES, openDatabase, userVersion } from "./database";
import { MIGRATIONS } from "./migrations";

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "clipper-db-"));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

function tables(db: ReturnType<typeof openDatabase>) {
  return (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as { name: string }[]).map((row) => row.name);
}

describe("openDatabase (SPEC-120 R1)", () => {
  it("creates the tables on a new file and records the version", () => {
    const db = openDatabase(join(root, "nested", "clipper.db"));
    expect(tables(db)).toEqual(["jobs", "projects", "settings"]);
    expect(userVersion(db)).toBe(MIGRATIONS.length);
    db.close();
  });

  it("runs only the pending migrations on reopen", () => {
    const path = join(root, "clipper.db");
    openDatabase(path, ["CREATE TABLE a (x)"]).close();
    const db = openDatabase(path, ["CREATE TABLE a (x)", "CREATE TABLE b (y)"]); // would fail if step 1 ran again
    expect(tables(db)).toEqual(["a", "b"]);
    expect(userVersion(db)).toBe(2);
    db.close();
  });

  it("refuses a database from a newer version without changing it", () => {
    const path = join(root, "clipper.db");
    openDatabase(path, ["CREATE TABLE a (x)", "CREATE TABLE b (y)"]).close();
    expect(() => openDatabase(path, ["CREATE TABLE a (x)"])).toThrow(MESSAGES.tooNew(2, 1));
    const db = openDatabase(path, ["CREATE TABLE a (x)", "CREATE TABLE b (y)"]);
    expect(userVersion(db)).toBe(2);
    db.close();
  });

  it("rolls back a failing migration", () => {
    const path = join(root, "clipper.db");
    expect(() => openDatabase(path, ["CREATE TABLE a (x)", "CREATE TABLE a (x)"])).toThrow();
    const db = openDatabase(path, ["CREATE TABLE a (x)"]);
    expect(userVersion(db)).toBe(1);
    db.close();
  });

  it("enforces foreign keys, so a project's jobs go with it", () => {
    const db = openDatabase(":memory:");
    db.prepare("INSERT INTO projects VALUES ('p1', 'n', 'd', 'en', 's', 't')").run();
    db.prepare("INSERT INTO jobs (id, project_id, kind, status, created_at) VALUES ('j1', 'p1', 'full', 'queued', 't')").run();
    expect(() => db.prepare("INSERT INTO jobs (id, project_id, kind, status, created_at) VALUES ('j2', 'nope', 'full', 'queued', 't')").run()).toThrow();
    db.prepare("DELETE FROM projects WHERE id = 'p1'").run();
    expect(db.prepare("SELECT count(*) AS n FROM jobs").get()).toEqual({ n: 0 });
  });
});
