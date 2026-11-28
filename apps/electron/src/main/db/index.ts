// SPEC-120 / ADR-0008: node:sqlite at databasePath(). Tables: projects, jobs, settings (clips in M4).
// The database is an index; project folders stay the source of truth (ADR-0005). No Electron here.

export { migrate, openDatabase, transaction, userVersion } from "./database";
export type { Database } from "./database";
