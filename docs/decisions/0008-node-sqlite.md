# ADR-0008: Built-in node:sqlite instead of better-sqlite3 + Drizzle

Status: Accepted (amends ADR-0005: the "SQLite" part stays, the library changes)
Date: 2026-11-28

## Context

ADR-0005 chose SQLite through better-sqlite3 + Drizzle. better-sqlite3 is a native module: it has
to be rebuilt for Electron's ABI, unpacked from the asar, and a build made for Electron no longer
loads in plain Node, where Vitest runs the main-process tests. Neither package is installed yet.

Electron 45 ships Node 24.22, whose built-in `node:sqlite` (`DatabaseSync`, SQLite 3.53) works
without a flag. The Node that runs the tests (26) has it too. Checked on the build PC on
2026-11-28: open, create, insert and select work in both.

The database is small: projects, jobs, settings (clips in M4). It is an index; project folders
stay the source of truth (ADR-0005).

## Decision

- Use `node:sqlite` (`DatabaseSync`) in the main process. No native module, no ORM.
- Plain SQL with parameters, behind small repository functions in `src/main/db/` and
  `src/main/jobs/` that take the database as a dependency, so tests use `:memory:`.
- Migrations: an ordered list of SQL steps; `PRAGMA user_version` records how many have run.
- Rows are turned into typed objects in one place per table; JSON columns are parsed with Zod.

## Consequences

- Nothing to rebuild or unpack for SQLite in SPEC-170's packaging.
- `src/main/db/` must not import `electron` (the path comes from main), so it runs in tests.
- If `node:sqlite` changes its API before it is marked stable, the changes stay inside
  `src/main/db/`.
- Drizzle's typed queries are gone; with three tables, hand-written SQL plus tests is enough.
