import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ImportState } from "@shared/types";
import { ProjectSchema } from "@shared/schemas";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDatabase } from "../db";
import type { Database } from "../db";
import type { DownloadOptions, DownloadResult } from "../media/ytdlp";
import { silentLogger } from "../pipeline/log";
import { createProjectService, MESSAGES as PROJECT_MESSAGES } from "../projects/service";
import { createImportService, MESSAGES } from "./service";
import type { ImportDeps } from "./service";

const URL = "https://www.youtube.com/watch?v=abc";
const SETTINGS = { clipCount: 5, minSec: 20, maxSec: 60, presets: ["youtube-shorts" as const] };

let root: string;
let db: Database;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "clipper-imports-"));
  db = openDatabase(":memory:");
});

afterEach(async () => {
  db.close();
  await rm(root, { recursive: true, force: true });
});

// a stand-in for yt-dlp: writes source.mp4, or fails, or waits for cancel
function fakeDownload(behaviour: "ok" | DownloadResult | "hang" = "ok") {
  return async (options: DownloadOptions): Promise<DownloadResult> => {
    options.onTitle?.("আমার ভিডিও — हिन्दी");
    options.onProgress?.({ receivedBytes: 50, totalBytes: 100, fraction: 0.5 });
    if (behaviour === "hang") {
      await writeFile(join(options.dir, "source.f137.mp4"), "partial");
      return new Promise((_resolve, reject) => options.signal?.addEventListener("abort", () => reject(options.signal?.reason)));
    }
    if (behaviour !== "ok") return behaviour;
    const path = join(options.dir, "source.mp4");
    await writeFile(path, "downloaded video");
    return { ok: true, path, title: "আমার ভিডিও — हिन्दी" };
  };
}

function setup(overrides: Partial<ImportDeps> = {}) {
  const states: ImportState[] = [];
  let ids = 0;
  const imports = createImportService({
    stagingRoot: () => join(root, "Projects", ".imports"),
    download: fakeDownload(),
    update: async () => ({ ok: true, message: "Updated yt-dlp to: stable@2026.12.01" }),
    onChange: (state) => states.push(state),
    log: silentLogger,
    now: () => Date.parse("2026-11-30T10:00:00.000Z"),
    newId: () => `imp-${++ids}`,
    ...overrides,
  });
  const settled = () => vi.waitFor(() => expect(["done", "failed", "cancelled"]).toContain(imports.current()?.status ?? "cancelled"));
  return { imports, states, settled };
}

describe("import service (SPEC-190)", () => {
  it("downloads into the staging folder and pushes progress, then done", async () => {
    const { imports, states, settled } = setup();
    expect(await imports.start(URL)).toEqual({ ok: true, importId: "imp-1" });
    await settled();
    expect(states.map((state) => state.status)).toEqual(["downloading", "downloading", "done"]);
    const done = imports.current();
    expect(done).toMatchObject({ status: "done", title: "আমার ভিডিও — हिन्दी", sizeBytes: 16 });
    expect(done?.status === "done" && done.path).toBe(join(root, "Projects", ".imports", "imp-1", "source.mp4"));
  });

  it("becomes a project: media/source.mp4, rights stored, named after the title, staging gone (R1)", async () => {
    const { imports, settled } = setup();
    const projects = createProjectService({ db, projectsRoot: () => join(root, "Projects"), trashItem: async () => {}, hasActiveJob: () => false, imports, log: silentLogger });
    await imports.start(URL);
    await settled();

    const created = await projects.create({ importId: "imp-1", language: "bn", settings: SETTINGS });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(created.project.name).toBe("আমার ভিডিও — हिन्दी");
    const project = ProjectSchema.parse(JSON.parse(await readFile(join(created.project.dir, "project.json"), "utf8")));
    expect(project.source).toMatchObject({ path: "media/source.mp4", copied: true, sizeBytes: 16 });
    expect(project.rights).toEqual({ confirmedAt: "2026-11-30T10:00:00.000Z", url: URL });
    expect(await readFile(join(created.project.dir, "media", "source.mp4"), "utf8")).toBe("downloaded video");
    expect(existsSync(join(root, "Projects", ".imports", "imp-1"))).toBe(false);
    expect(imports.current()).toBeNull();

    // the same import can't make a second project
    expect(await projects.create({ importId: "imp-1", language: "bn", settings: SETTINGS })).toEqual({ ok: false, message: PROJECT_MESSAGES.importGone });
  });

  it("maps a failure to the spec's message and offers the update only for extractor errors (R4)", async () => {
    const extractor = setup({ download: fakeDownload({ ok: false, kind: "extractor", detail: "ERROR: Unable to extract" }) });
    await extractor.imports.start(URL);
    await extractor.settled();
    expect(extractor.imports.current()).toMatchObject({ status: "failed", message: MESSAGES.extractor, canUpdate: true });
    expect(existsSync(join(root, "Projects", ".imports", "imp-1"))).toBe(false);

    const login = setup({ download: fakeDownload({ ok: false, kind: "login", detail: "ERROR: Private video" }) });
    await login.imports.start(URL);
    await login.settled();
    expect(login.imports.current()).toMatchObject({ status: "failed", message: MESSAGES.login, canUpdate: false });
  });

  it("cancels a running download and removes its staging folder (R2)", async () => {
    const { imports, settled } = setup({ download: fakeDownload("hang") });
    await imports.start(URL);
    await vi.waitFor(() => expect(existsSync(join(root, "Projects", ".imports", "imp-1", "source.f137.mp4"))).toBe(true));
    expect(await imports.start(URL)).toEqual({ ok: false, message: MESSAGES.busy }); // R7: one at a time
    await imports.cancel("imp-1");
    await settled();
    expect(imports.current()).toMatchObject({ status: "cancelled" });
    expect(existsSync(join(root, "Projects", ".imports", "imp-1"))).toBe(false);
  });

  it("deletes an unused download when a new import starts, or when it is thrown away (R7)", async () => {
    const { imports, settled } = setup();
    await imports.start(URL);
    await settled();
    await imports.start(URL);
    await settled();
    expect(existsSync(join(root, "Projects", ".imports", "imp-1"))).toBe(false);
    expect(existsSync(join(root, "Projects", ".imports", "imp-2", "source.mp4"))).toBe(true);

    await imports.cancel("imp-2");
    expect(existsSync(join(root, "Projects", ".imports", "imp-2"))).toBe(false);
    expect(imports.current()).toBeNull();
  });

  it("empties .imports at start-up (R7)", async () => {
    const leftover = join(root, "Projects", ".imports", "old");
    await mkdir(leftover, { recursive: true });
    await writeFile(join(leftover, "source.mp4"), "x");
    await setup().imports.cleanup();
    expect(existsSync(join(root, "Projects", ".imports"))).toBe(false);
  });

  it("reports the updater's version line, or a plain failure (R4)", async () => {
    expect(await setup().imports.updateDownloader()).toEqual({ ok: true, message: "Updated yt-dlp to: stable@2026.12.01" });
    const failing = setup({ update: async () => ({ ok: false, detail: "network down" }) });
    expect(await failing.imports.updateDownloader()).toEqual({ ok: false, message: MESSAGES.updateFailed });
  });
});
