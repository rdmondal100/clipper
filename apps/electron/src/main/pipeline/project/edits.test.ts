import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Clip, ClipEdits, StageName } from "@shared/schemas";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { silentLogger } from "../log";
import { createRunner } from "../runner";
import type { Stage } from "../stage";
import { applyEdits, clearEdits, createProject, readEffectiveClip, writeEdits, writeJsonAtomic } from ".";
import type { ProjectPaths } from ".";

let root: string;
let paths: ProjectPaths;

function clip(id: string, start: number, end: number): Clip {
  return { id, candidateId: id, start, end, firstSegment: 0, lastSegment: 1, title: `t ${id}`, hook: "h", total: 50, flags: [] };
}

const EDITS: ClipEdits = { schemaVersion: 1, start: 11, end: 29, captionStyle: "boxed", layout: "split", status: "kept", words: [{ w: "a", s: 0, e: 1 }], updatedAt: "2026-11-29T10:00:00.000Z" };

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "clipper-edits-"));
  const source = join(root, "s.mp4");
  await writeFile(source, "v");
  paths = (await createProject({ root: join(root, "p"), sourcePath: source, language: "hi", settings: { clipCount: 2, minSec: 5, maxSec: 60, presets: ["youtube-shorts"] } })).paths;
  await writeJsonAtomic(paths.clips, { schemaVersion: 1, clips: [clip("c01", 10, 30), clip("c02", 40, 60)] });
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("clip edits (SPEC-150)", () => {
  it("applies the edges and keeps the other edit fields for the stages", async () => {
    expect(applyEdits(clip("c01", 10, 30), undefined)).toEqual(clip("c01", 10, 30));
    expect(applyEdits(clip("c01", 10, 30), EDITS)).toEqual({ ...clip("c01", 10, 30), start: 11, end: 29, edits: EDITS });
    await writeEdits(paths, "c01", EDITS);
    expect(await readEffectiveClip(paths, "c01", silentLogger)).toMatchObject({ start: 11, end: 29, edits: { layout: "split", captionStyle: "boxed" } });
    expect(await readEffectiveClip(paths, "c02", silentLogger)).toEqual(clip("c02", 40, 60));
    expect(await readEffectiveClip(paths, "c99", silentLogger)).toBeUndefined();
    await clearEdits(paths, "c01");
    expect(await readEffectiveClip(paths, "c01", silentLogger)).toEqual(clip("c01", 10, 30));
  });

  it("an edit reruns only that clip's per-clip stages, and only its files change", async () => {
    // fake per-clip stages that write a file per clip from what they see (the effective clip)
    const stage = (name: StageName): Stage => ({
      name,
      version: 1,
      perClip: true,
      readsSource: false,
      settingsKey: () => null,
      run: async (ctx, clipId) => {
        const seen = await readEffectiveClip(ctx.dir, clipId ?? "", silentLogger);
        const file = join(ctx.dir.dir, "stages", `${name}-${clipId}.out`);
        await writeFile(file, JSON.stringify({ start: seen?.start, end: seen?.end, layout: seen?.edits?.layout ?? null }));
        return { outputs: [file] };
      },
    });
    const runner = createRunner({ stages: [stage("reframe"), stage("captions"), stage("render")], log: silentLogger });
    const signal = new AbortController().signal;
    const hash = async (name: string) => createHash("sha256").update(await readFile(join(paths.dir, "stages", name))).digest("hex");
    const files = ["reframe-c01.out", "captions-c01.out", "render-c01.out", "reframe-c02.out", "captions-c02.out", "render-c02.out"];

    expect(await runner.run(paths.dir, { signal })).toMatchObject({ ok: true });
    const before = await Promise.all(files.map(hash));

    await writeEdits(paths, "c02", { ...EDITS, start: 41, end: 59 });
    const rerun = await runner.run(paths.dir, { signal, clipIds: ["c02"] });
    if (!rerun.ok) throw new Error(JSON.stringify(rerun));
    expect(rerun.ran).toEqual([
      { stage: "reframe", clipId: "c02" },
      { stage: "captions", clipId: "c02" },
      { stage: "render", clipId: "c02" },
    ]);
    const after = await Promise.all(files.map(hash));
    expect(after.slice(0, 3)).toEqual(before.slice(0, 3)); // c01 untouched
    expect(after.slice(3).every((value, index) => value !== before[index + 3])).toBe(true);
    expect(JSON.parse(await readFile(join(paths.dir, "stages", "render-c02.out"), "utf8"))).toEqual({ start: 41, end: 59, layout: "split" });

    // a full run afterwards finds everything cached: c01's hash never moved
    const again = await runner.run(paths.dir, { signal });
    expect(again.ok && again.ran).toEqual([]);
  });
});
