import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase } from "../db";
import type { Database } from "../db";
import { silentLogger } from "../pipeline/log";
import { projectPaths, writeJsonAtomic } from "../pipeline/project";
import { listProjectRows } from "./repo";
import { createProjectService, MESSAGES } from "./service";
import type { ProjectServiceDeps } from "./service";

let root: string;
let db: Database;
let source: string;
const SETTINGS = { clipCount: 5, minSec: 20, maxSec: 60, presets: ["youtube-shorts" as const] };

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "clipper-projects-"));
  db = openDatabase(":memory:");
  source = join(root, "আমার ভিডিও.mp4");
  await writeFile(source, "not really a video");
});

afterEach(async () => {
  db.close();
  await rm(root, { recursive: true, force: true });
});

function service(overrides: Partial<ProjectServiceDeps> = {}) {
  const trashed: string[] = [];
  const projects = createProjectService({
    db,
    projectsRoot: () => join(root, "Projects"),
    trashItem: async (path) => {
      trashed.push(path);
      await rm(path, { recursive: true, force: true });
    },
    hasActiveJob: () => false,
    log: silentLogger,
    ...overrides,
  });
  return { projects, trashed };
}

describe("project service (SPEC-120 R3, R4)", () => {
  it("creates the folder and the row, named after the video", async () => {
    const { projects } = service();
    const result = await projects.create({ sourcePath: source, language: "bn", settings: SETTINGS });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.project).toMatchObject({ name: "আমার ভিডিও", language: "bn", sourceName: "আমার ভিডিও.mp4" });
    expect(existsSync(join(result.project.dir, "project.json"))).toBe(true);
    expect((await projects.list()).map((project) => project.id)).toEqual([result.project.id]);
  });

  it("removes the new folder when the row can't be inserted", async () => {
    db.exec("CREATE TRIGGER refuse BEFORE INSERT ON projects BEGIN SELECT RAISE(ABORT, 'disk said no'); END");
    const { projects } = service();
    const result = await projects.create({ sourcePath: source, language: "en", settings: SETTINGS });
    expect(result).toEqual({ ok: false, message: MESSAGES.createFailed("disk said no") });
    expect(await readdir(join(root, "Projects"))).toEqual([]);
  });

  it("reports a missing video without creating anything", async () => {
    const { projects } = service();
    const result = await projects.create({ sourcePath: join(root, "gone.mp4"), language: "hi", settings: SETTINGS });
    expect(result.ok).toBe(false);
    expect(listProjectRows(db)).toEqual([]);
  });

  it("trashes the folder and removes the row, but not while a job runs", async () => {
    const busy = service({ hasActiveJob: () => true });
    const created = await busy.projects.create({ sourcePath: source, language: "en", settings: SETTINGS });
    if (!created.ok) throw new Error(created.message);
    expect(await busy.projects.remove(created.project.id)).toEqual({ ok: false, message: MESSAGES.busy });

    const { projects, trashed } = service();
    expect(await projects.remove(created.project.id)).toEqual({ ok: true });
    expect(trashed).toEqual([created.project.dir]);
    expect(existsSync(source)).toBe(true); // the video is never touched
    expect(await projects.list()).toEqual([]);
    expect(await projects.remove(created.project.id)).toEqual({ ok: false, message: MESSAGES.notFound });
  });

  it("reads finished clips and their exports into the detail, with media:// thumbnails", async () => {
    const { projects } = service();
    const created = await projects.create({ sourcePath: source, language: "bn", settings: SETTINGS });
    if (!created.ok) throw new Error(created.message);
    const paths = projectPaths(created.project.dir);
    await writeJsonAtomic(paths.clips, {
      schemaVersion: 1,
      clips: [{ id: "c01", candidateId: "c01", start: 2, end: 30, firstSegment: 0, lastSegment: 3, title: "আজকের কথা", hook: "শুনুন", total: 77, flags: ["starts-mid-thought"] }],
    });
    await writeJsonAtomic(paths.exportMeta("c01"), {
      schemaVersion: 1,
      clipId: "c01",
      language: "bn",
      title: "আজকের কথা",
      hook: "শুনুন",
      start: 2,
      end: 30,
      files: [{ presetId: "youtube-shorts", video: "exports/c01_youtube-shorts.mp4", thumbnail: "exports/c01_youtube-shorts.jpg" }],
    });

    const detail = await projects.detail(created.project.id);
    const thumbnail = `media://project/${created.project.id}/exports/c01_youtube-shorts.jpg`;
    expect(detail).toMatchObject({ sourceMissing: false, settings: SETTINGS, thumbnail, clipCount: 1 });
    expect(detail?.clips).toEqual([
      {
        id: "c01",
        title: "আজকের কথা",
        hook: "শুনুন",
        start: 2,
        end: 30,
        total: 77,
        flags: ["starts-mid-thought"],
        thumbnail,
        files: [{ presetId: "youtube-shorts", video: "exports/c01_youtube-shorts.mp4", thumbnail: "exports/c01_youtube-shorts.jpg" }],
      },
    ]);
    expect((await projects.list())[0]?.thumbnail).toBe(thumbnail);

    await rm(source);
    expect((await projects.detail(created.project.id))?.sourceMissing).toBe(true);
  });
});

describe("moving all projects (SPEC-155 R21, R22)", () => {
  async function two() {
    const { projects } = service();
    const first = await projects.create({ sourcePath: source, language: "en", settings: SETTINGS });
    const second = await projects.create({ sourcePath: source, language: "hi", settings: SETTINGS });
    if (!first.ok || !second.ok) throw new Error("create failed");
    return { projects, first: first.project, second: second.project };
  }

  it("moves projects into the new folder, updates the rows and leaves ones already there", async () => {
    const { projects, first, second } = await two();
    const target = join(root, "Elsewhere");
    expect(await projects.moveAll(target)).toEqual({ ok: true, moved: 2, failed: [] });
    expect(existsSync(first.dir)).toBe(false);
    const rows = listProjectRows(db);
    expect(rows.map((row) => row.dir).sort()).toEqual([join(target, basename(first.dir)), join(target, basename(second.dir))].sort());
    expect((await projects.detail(first.id))?.language).toBe("en");
    expect(await projects.moveAll(target)).toEqual({ ok: true, moved: 0, failed: [] });
  });

  it("moves nothing while a job is active", async () => {
    const { first } = await two();
    const { projects } = service({ hasActiveJob: (id) => id === first.id });
    const result = await projects.moveAll(join(root, "Elsewhere"));
    expect(result).toEqual({ ok: false, message: MESSAGES.busyMove });
    expect(existsSync(first.dir)).toBe(true);
  });

  it("reports a taken name or a missing folder and still moves the rest", async () => {
    const { projects, first, second } = await two();
    const target = join(root, "Elsewhere");
    await mkdir(join(target, basename(first.dir)), { recursive: true });
    const result = await projects.moveAll(target);
    expect(result).toEqual({ ok: true, moved: 1, failed: [first.name] });
    expect(existsSync(first.dir)).toBe(true);
    expect(existsSync(join(target, basename(second.dir), "project.json"))).toBe(true);
  });
});
