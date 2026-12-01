import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Clip, ClipEdits, ClipEditsV1, StageName } from "@shared/schemas";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { silentLogger } from "../log";
import { createRunner } from "../runner";
import type { Stage } from "../stage";
import { applyEdits, clearEdits, commitEdits, createProject, historyState, migrateEdits, readEdits, readEffectiveClip, stepEdits, writeEdits, writeJsonAtomic } from ".";
import type { ProjectPaths } from ".";

let root: string;
let paths: ProjectPaths;

function clip(id: string, start: number, end: number): Clip {
  return { id, candidateId: id, start, end, firstSegment: 0, lastSegment: 1, title: `t ${id}`, hook: "h", total: 50, flags: [] };
}

const EDITS: ClipEditsV1 = { schemaVersion: 1, start: 11, end: 29, captionStyle: "boxed", layout: "split", status: "kept", words: [{ w: "a", s: 0, e: 1 }], updatedAt: "2026-11-29T10:00:00.000Z" };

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
    expect(applyEdits(clip("c01", 10, 30), EDITS)).toEqual({ ...clip("c01", 10, 30), start: 11, end: 29, edits: migrateEdits(EDITS, clip("c01", 10, 30)), words: [{ w: "a", s: 0, e: 1 }] });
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

describe("edit document v2 (SPEC-210)", () => {
  const listed = clip("c01", 10, 30);
  const v2 = (main: ClipEdits["main"], extra: Partial<ClipEdits> = {}): ClipEdits => ({ schemaVersion: 2, main, updatedAt: "2026-12-01T10:00:00.000Z", ...extra });

  it("migrates every v1 field, words onto source time, without rewriting the file (R1)", async () => {
    expect(migrateEdits(EDITS, listed)).toEqual({
      schemaVersion: 2,
      main: [{ id: "s1", srcStart: 11, srcEnd: 29 }],
      words: [{ w: "a", s: 11, e: 12 }],
      captionStyle: "boxed",
      layout: "split",
      status: "kept",
      updatedAt: EDITS.updatedAt,
    });
    expect(migrateEdits({ schemaVersion: 1, facecamPlacement: "top-left", updatedAt: EDITS.updatedAt }, listed)).toMatchObject({ main: [{ srcStart: 10, srcEnd: 30 }], facecamPlacement: "top-left" });
    await writeEdits(paths, "c01", EDITS);
    await readEffectiveClip(paths, "c01", silentLogger);
    expect(await readEdits(paths, "c01", silentLogger)).toEqual(EDITS);
  });

  it("spans the main track and hides words in a cut (R4)", () => {
    const doc = v2([{ id: "a", srcStart: 10, srcEnd: 15 }, { id: "b", srcStart: 20, srcEnd: 30 }], { words: [{ w: "ক্ষমা", s: 11, e: 12 }, { w: "cut", s: 17, e: 18 }, { w: "स्वप्न", s: 21, e: 22 }] });
    const effective = applyEdits(listed, doc);
    expect([effective.start, effective.end]).toEqual([10, 30]);
    expect(effective.words).toEqual([{ w: "ক্ষমা", s: 1, e: 2 }, { w: "स्वप्न", s: 6, e: 7 }]);
  });

  it("undoes and redoes, coalesces quick saves, and survives a reload (R5, R6)", async () => {
    const at = (sec: number) => new Date(Date.UTC(2026, 11, 1, 10, 0, sec));
    const one = v2([{ id: "s1", srcStart: 10, srcEnd: 30 }], { layout: "fill" });
    const two = v2([{ id: "s1", srcStart: 10, srcEnd: 30 }], { layout: "split" });
    const three = v2([{ id: "s1", srcStart: 12, srcEnd: 30 }], { layout: "split" });
    const typed = v2([{ id: "s1", srcStart: 12, srcEnd: 30 }], { layout: "fit-blur" });
    await commitEdits(paths, "c01", undefined, one, at(0), silentLogger);
    await commitEdits(paths, "c01", one, two, at(5), silentLogger);
    await commitEdits(paths, "c01", two, three, at(10), silentLogger);
    await commitEdits(paths, "c01", three, typed, at(10.5), silentLogger); // within 1 s: same step as "three"
    expect(await historyState(paths, "c01", silentLogger)).toEqual({ canUndo: true, canRedo: false });

    expect(await stepEdits(paths, "c01", "undo", silentLogger)).toBe(true);
    expect(await readEdits(paths, "c01", silentLogger)).toEqual(two);
    expect(await stepEdits(paths, "c01", "undo", silentLogger)).toBe(true);
    expect(await stepEdits(paths, "c01", "undo", silentLogger)).toBe(true);
    expect(await readEdits(paths, "c01", silentLogger)).toBeUndefined(); // back to the pipeline's version
    expect(await stepEdits(paths, "c01", "undo", silentLogger)).toBe(false);
    expect(await stepEdits(paths, "c01", "redo", silentLogger)).toBe(true);
    expect(await stepEdits(paths, "c01", "redo", silentLogger)).toBe(true);
    expect(await stepEdits(paths, "c01", "redo", silentLogger)).toBe(true);
    expect(await readEdits(paths, "c01", silentLogger)).toEqual(typed);
    expect(await historyState(paths, "c01", silentLogger)).toEqual({ canUndo: true, canRedo: false });

    // a new edit after an undo drops the redo steps
    await stepEdits(paths, "c01", "undo", silentLogger);
    await commitEdits(paths, "c01", two, one, at(30), silentLogger);
    expect(await historyState(paths, "c01", silentLogger)).toEqual({ canUndo: true, canRedo: false });

    // R7: reset removes the history too
    await clearEdits(paths, "c01");
    expect(await historyState(paths, "c01", silentLogger)).toEqual({ canUndo: false, canRedo: false });
  });

  it("keeps the document when the history file is damaged (Errors)", async () => {
    const doc = v2([{ id: "s1", srcStart: 10, srcEnd: 30 }], { layout: "fill" });
    await commitEdits(paths, "c01", undefined, doc, new Date(), silentLogger);
    await writeFile(paths.edits("c01").replace(/.json$/, ".history.json"), "{ not json");
    expect(await readEdits(paths, "c01", silentLogger)).toEqual(doc);
    expect(await historyState(paths, "c01", silentLogger)).toEqual({ canUndo: false, canRedo: false });
  });

  it("caps the history at 200 steps (R5)", async () => {
    let before: ClipEdits | undefined;
    for (let index = 0; index < 205; index += 1) {
      const doc = v2([{ id: "s1", srcStart: 10, srcEnd: 30 }], { captionStyle: `s${index}` });
      await commitEdits(paths, "c01", before, doc, new Date(Date.UTC(2026, 11, 1, 10, 0, index * 2)), silentLogger);
      before = doc;
    }
    let steps = 0;
    while (await stepEdits(paths, "c01", "undo", silentLogger)) steps += 1;
    expect(steps).toBe(200);
  });
});
