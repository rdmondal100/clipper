import { existsSync } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { mediaUrl } from "@shared/media";
import { ClipsSchema, ExportMetaSchema } from "@shared/schemas";
import type { Project } from "@shared/schemas";
import type { ClipResult, CreateProjectRequest, ProjectDetail, ProjectSummary, Result } from "@shared/types";
import type { Database } from "../db";
import type { ImportService } from "../imports";
import type { Logger } from "../pipeline/log";
import { checkSource, createProject, projectPaths, readJsonFile, readProject } from "../pipeline/project";
import { moveFolder } from "./move";
import { deleteProjectRow, getProjectRow, insertProject, listProjectRows, updateProjectDir } from "./repo";
import type { ProjectRow } from "./repo";

type ProjectServiceDeps = {
  db: Database;
  projectsRoot: () => string; // from settings (SPEC-155), read at creation time
  trashItem: (path: string) => Promise<void>; // shell.trashItem in the app
  hasActiveJob: (projectId: string) => boolean;
  imports?: Pick<ImportService, "finished" | "release">; // SPEC-190
  log: Logger;
};

type CreateInput = CreateProjectRequest;

const MESSAGES = {
  notFound: "This project no longer exists.",
  busy: "Stop the running job before deleting this project.",
  busyMove: "Wait for the running jobs to finish (or cancel them) before moving projects.",
  createFailed: (reason: string) => `Couldn't create the project: ${reason}`,
  importGone: "The downloaded video is gone. Download it again.",
  untitled: "Imported video",
};

function errorText(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

// the clips a finished run left behind; a project without them (yet) has none
async function readClipResults(row: ProjectRow, log: Logger): Promise<ClipResult[]> {
  const paths = projectPaths(row.dir);
  const clips = await readJsonFile(paths.clips, ClipsSchema, log);
  if (!clips) return [];
  const results: ClipResult[] = [];
  for (const clip of clips.clips) {
    const meta = await readJsonFile(paths.exportMeta(clip.id), ExportMetaSchema, log);
    const files = meta?.files ?? [];
    const first = files[0];
    results.push({
      id: clip.id,
      title: clip.title,
      hook: clip.hook,
      start: clip.start,
      end: clip.end,
      total: clip.total,
      flags: clip.flags,
      files,
      ...(first ? { thumbnail: mediaUrl(row.id, first.thumbnail) } : {}),
    });
  }
  return results;
}

function summary(row: ProjectRow, clips: ClipResult[]): ProjectSummary {
  const thumbnail = clips.find((clip) => clip.thumbnail)?.thumbnail;
  return {
    id: row.id,
    name: row.name,
    dir: row.dir,
    language: row.language,
    sourceName: basename(row.sourcePath),
    createdAt: row.createdAt,
    clipCount: clips.length,
    ...(thumbnail ? { thumbnail } : {}),
  };
}

// SPEC-120 R3, R4: the app's side of SPEC-010 — folders on disk, rows in the index
function createProjectService(deps: ProjectServiceDeps) {
  const { db, log } = deps;

  async function create(input: CreateInput): Promise<Result<{ project: ProjectSummary }>> {
    let created: Awaited<ReturnType<typeof createProject>>;
    const base = { root: deps.projectsRoot(), language: input.language, settings: input.settings };
    // SPEC-190: a finished import is moved in, named after its title, with the rights confirmation
    const imported = "importId" in input ? deps.imports?.finished(input.importId) : undefined;
    if ("importId" in input && !imported) return { ok: false, message: MESSAGES.importGone };
    try {
      created = imported
        ? await createProject({
            ...base,
            sourcePath: imported.path,
            moveSource: true,
            name: imported.title || MESSAGES.untitled,
            rights: { confirmedAt: imported.confirmedAt, url: imported.url },
          })
        : await createProject({ ...base, sourcePath: (input as { sourcePath: string }).sourcePath });
    } catch (error) {
      return { ok: false, message: MESSAGES.createFailed(errorText(error)) };
    }
    if ("importId" in input) await deps.imports?.release(input.importId);
    const { project, paths } = created;
    const row: ProjectRow = { id: project.id, name: project.name, dir: paths.dir, language: project.language, sourcePath: project.source.path, createdAt: project.createdAt };
    try {
      insertProject(db, row);
    } catch (error) {
      await rm(paths.dir, { recursive: true, force: true }); // R3: no folder without a row
      return { ok: false, message: MESSAGES.createFailed(errorText(error)) };
    }
    return { ok: true, project: summary(row, []) };
  }

  async function remove(id: string): Promise<Result> {
    const row = getProjectRow(db, id);
    if (!row) return { ok: false, message: MESSAGES.notFound };
    if (deps.hasActiveJob(id)) return { ok: false, message: MESSAGES.busy };
    // a folder deleted outside Clipper only needs its row removed
    if (existsSync(row.dir)) await deps.trashItem(row.dir);
    deleteProjectRow(db, id);
    return { ok: true };
  }

  async function list(): Promise<ProjectSummary[]> {
    const rows = listProjectRows(db);
    return Promise.all(rows.map(async (row) => summary(row, await readClipResults(row, log))));
  }

  async function detail(id: string): Promise<ProjectDetail | null> {
    const row = getProjectRow(db, id);
    if (!row) return null;
    let project: Project;
    try {
      project = await readProject(row.dir, log);
    } catch {
      return null; // the folder was moved or deleted outside Clipper
    }
    const clips = await readClipResults(row, log);
    const source = await checkSource(projectPaths(row.dir), project);
    return { ...summary(row, clips), settings: project.settings, clips, sourceMissing: !source.ok };
  }

  // SPEC-155 R21, R22: bring every project into root; skipped ones are named, the rest still move
  async function moveAll(root: string): Promise<Result<{ moved: number; failed: string[] }>> {
    const rows = listProjectRows(db);
    if (rows.some((row) => deps.hasActiveJob(row.id))) return { ok: false, message: MESSAGES.busyMove };
    const target = resolve(root);
    let moved = 0;
    const failed: string[] = [];
    for (const row of rows) {
      if (resolve(dirname(row.dir)).toLowerCase() === target.toLowerCase()) continue;
      const to = join(target, basename(row.dir));
      if (!existsSync(row.dir) || existsSync(to)) {
        failed.push(row.name);
        continue;
      }
      try {
        await mkdir(target, { recursive: true });
        await moveFolder(row.dir, to, () => updateProjectDir(db, row.id, to));
        moved += 1;
      } catch (error) {
        log.warn("moving a project failed", errorText(error));
        failed.push(row.name);
      }
    }
    return { ok: true, moved, failed };
  }

  return { create, remove, moveAll, list, detail, get: (id: string) => getProjectRow(db, id) };
}

type ProjectService = ReturnType<typeof createProjectService>;

export { createProjectService, MESSAGES };
export type { CreateInput, ProjectService, ProjectServiceDeps };
