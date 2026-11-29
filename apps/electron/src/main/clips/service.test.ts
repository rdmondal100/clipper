import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ClipEditsSchema } from "@shared/schemas";
import type { Word } from "@shared/schemas";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { silentLogger } from "../pipeline/log";
import { createProject, readJsonFile, writeJsonAtomic } from "../pipeline/project";
import type { ProjectPaths } from "../pipeline/project";
import { createClipService, MESSAGES, safeFolderName } from "./service";

// twelve Bangla words, 1 s each with 0.5 s gaps, on a 40 s video
const TEXTS = ["আমি", "আজ", "তোমাকে", "একটা", "গল্প", "বলব", "যেটা", "কেউ", "জানে", "না", "শোনো", "মন দিয়ে"].flatMap((text) => text.split(" "));
const WORDS: Word[] = TEXTS.map((w, index) => ({ w, s: 2 + index * 1.5, e: 3 + index * 1.5 }));
const STYLES = {
  schemaVersion: 1 as const,
  default: "bold-pop",
  styles: [{ id: "bold-pop", label: "Bold pop", fontSize: 76, text: "FFFFFF", outline: "000000", outlineWidth: 7, box: null, highlight: "FFD60A" }],
};

let root: string;
let paths: ProjectPaths;
let projectId: string;
let clock: number;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "clipper-clips-"));
  const source = join(root, "source.mp4");
  await writeFile(source, "video");
  const made = await createProject({ root: join(root, "projects"), sourcePath: source, language: "bn", settings: { clipCount: 3, minSec: 5, maxSec: 15, presets: ["youtube-shorts", "tiktok"] } });
  paths = made.paths;
  projectId = made.project.id;
  await writeJsonAtomic(paths.transcript, { schemaVersion: 1, language: "bn", provider: "fake", model: "base", durationSec: 40, words: WORDS, scriptCheck: { ok: true }, warnings: [] });
  await writeJsonAtomic(paths.loudness, { schemaVersion: 1, windowSec: 0.5, dbfs: Array.from({ length: 80 }, (_value, index) => -30 + (index % 5)) });
  // c01 covers words 0–5: 1.85 → 10.8 (word 5 ends at 10.5, word 6 starts at 11)
  await writeJsonAtomic(paths.clips, { schemaVersion: 1, clips: [{ id: "c01", candidateId: "c01", start: 1.85, end: 10.8, firstSegment: 0, lastSegment: 1, title: "আমার গল্প", hook: "শোনো", total: 80, flags: [] }] });
  await writeJsonAtomic(paths.candidates, { schemaVersion: 1, promptVersion: "v1", provider: "fake", model: "fake", candidates: [{ id: "c01", startSegmentId: 0, endSegmentId: 1, title: "আমার গল্প", hook: "শোনো", reason: "Strong personal hook", scores: { hook: 8, standalone: 8, payoff: 8, emotion: 8, clarity: 8 }, start: 2, end: 11, total: 80, windowIndex: 0 }], warnings: [], usage: { calls: 1, inputTokens: 1, outputTokens: 1 } });
  await mkdir(join(paths.dir, "exports"), { recursive: true });
  for (const preset of ["youtube-shorts", "tiktok"]) {
    await writeFile(paths.exportVideo("c01", preset), `video ${preset}`);
    await writeFile(paths.exportThumb("c01", preset), "jpg");
  }
  await writeJsonAtomic(paths.exportMeta("c01"), {
    schemaVersion: 1, clipId: "c01", language: "bn", title: "আমার গল্প", hook: "শোনো", start: 1.85, end: 10.8,
    files: ["youtube-shorts", "tiktok"].map((presetId) => ({ presetId, video: `exports/c01_${presetId}.mp4`, thumbnail: `exports/c01_${presetId}.jpg` })),
  });
  // the renders are from a while ago, so a fresh edit is newer
  const old = new Date("2026-11-01T00:00:00Z");
  for (const preset of ["youtube-shorts", "tiktok"]) await utimes(paths.exportVideo("c01", preset), old, old);
  clock = Date.parse("2026-11-29T10:00:00Z");
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

function service() {
  return createClipService({ projectDir: (id) => (id === projectId ? paths.dir : undefined), captionStyles: async () => STYLES, log: silentLogger, now: () => new Date(clock++) });
}

describe("clip service (SPEC-150)", () => {
  it("returns the clip with its words, pages, waveform, nearby words, style and files", async () => {
    const result = await service().get(projectId, "c01");
    if (!result.ok) throw new Error(result.message);
    const { clip } = result;
    expect(clip).toMatchObject({ id: "c01", language: "bn", reason: "Strong personal hook", start: 1.85, end: 10.8, layout: "auto", edited: false, stale: false, limits: { minSec: 5, maxSec: 15, durationSec: 40 } });
    expect(clip.words.map((word) => word.w)).toEqual(TEXTS.slice(0, 6));
    expect(clip.words[0]).toEqual({ w: "আমি", s: 0.15, e: 1.15 }); // clip time
    expect(clip.pages.flatMap((page) => page.lines).join(" ")).toBe(TEXTS.slice(0, 6).join(" "));
    expect(clip.nearbyWords).toHaveLength(TEXTS.length); // everything within ±10 s
    expect(clip.waveform.start).toBe(0);
    expect(clip.captionStyle.id).toBe("bold-pop");
    expect(clip.files.map((file) => file.video)).toEqual([`media://project/${projectId}/exports/c01_youtube-shorts.mp4`, `media://project/${projectId}/exports/c01_tiktok.mp4`]);
    expect(clip.proxy).toBeUndefined(); // no proxy in this project
  });

  it("saves a valid trim, marks the clip edited and stale, and refuses bad ones (R2)", async () => {
    const clips = service();
    const trimmed = await clips.update(projectId, "c01", { end: 9.8 }); // 9.8 is inside word 5 (9.5–10.5): refused
    expect(trimmed).toEqual({ ok: false, message: MESSAGES.insideWord });
    const ok = await clips.update(projectId, "c01", { start: 4.85, end: 12.3 }); // both in gaps
    expect(ok).toMatchObject({ ok: true, clip: { start: 4.85, end: 12.3, edited: true, stale: true, original: { start: 1.85, end: 10.8 } } });
    expect(await clips.update(projectId, "c01", { end: 7 })).toEqual({ ok: false, message: MESSAGES.tooShort(5) });
    expect(await clips.update(projectId, "c01", { start: 0, end: 20 })).toEqual({ ok: false, message: MESSAGES.tooLong(15) });
    expect(await clips.update(projectId, "c01", { start: 5, end: 3 })).toEqual({ ok: false, message: MESSAGES.badRange });
  });

  it("retimes edited caption text, keeping unchanged words' times (R3)", async () => {
    const clips = service();
    const before = await clips.get(projectId, "c01");
    if (!before.ok) throw new Error(before.message);
    const texts = before.clip.pages.map((page) => page.lines.join("\n"));
    // the 0.5 s gaps start a new page every word (SPEC-090 R3), so find the page that has আজ
    const page = texts.findIndex((text) => text.split(/\s/).includes("আজ"));
    texts[page] = (texts[page] ?? "").replace("আজ", "এখন"); // one word replaced
    const after = await clips.update(projectId, "c01", { pageTexts: texts });
    if (!after.ok) throw new Error(after.message);
    const word = (w: string) => after.clip.words.find((item) => item.w === w);
    expect(word("এখন")).toEqual({ w: "এখন", s: 1.65, e: 2.65 }); // আজ's old slot
    expect(word("আমি")).toEqual({ w: "আমি", s: 0.15, e: 1.15 });
    const edits = await readJsonFile(paths.edits("c01"), ClipEditsSchema, silentLogger);
    expect(edits?.words?.map((item) => item.w)).toContain("এখন");
    expect(await clips.update(projectId, "c01", { pageTexts: ["only one page"] })).toMatchObject({ ok: false });
  });

  it("shifts edited words when the start moves, and drops those outside the new range", async () => {
    const clips = service();
    const before = await clips.get(projectId, "c01");
    if (!before.ok) throw new Error(before.message);
    await clips.update(projectId, "c01", { pageTexts: before.clip.pages.map((page) => page.lines.join("\n")) });
    const moved = await clips.update(projectId, "c01", { start: 3.35 }); // drops word 0
    if (!moved.ok) throw new Error(moved.message);
    expect(moved.clip.words[0]).toEqual({ w: "আজ", s: 0.15, e: 1.15 });
    expect(moved.clip.words.map((word) => word.w)).not.toContain("আমি");
  });

  it("saves style, layout and keep/discard, and resets to the pipeline's version (R7, R8, R10)", async () => {
    const clips = service();
    expect(await clips.update(projectId, "c01", { captionStyle: "boxed", layout: "split", status: "discarded" })).toMatchObject({ ok: true, clip: { layout: "split", status: "discarded" } });
    const reset = await clips.reset(projectId, "c01");
    expect(reset).toMatchObject({ ok: true, clip: { layout: "auto", edited: false } });
    expect(existsSync(paths.edits("c01"))).toBe(false);
  });

  it("saves a face reaction override and drops it again with \"project\" (SPEC-085 R10)", async () => {
    const clips = service();
    expect(await clips.update(projectId, "c01", { facecamPlacement: "bottom-left" })).toMatchObject({ ok: true, clip: { facecamPlacement: "bottom-left", gaming: false } });
    expect(await clips.update(projectId, "c01", { facecamPlacement: "project" })).toMatchObject({ ok: true, clip: { facecamPlacement: "project" } });
    await clips.reset(projectId, "c01");
  });

  it("exports every preset file and a clips.txt in the project's script (R9)", async () => {
    const folder = join(root, "Videos", "Clipper", "আমার প্রজেক্ট");
    const result = await service().exportClips(projectId, ["c01"], folder);
    expect(result).toEqual({ ok: true, folder, files: 2 });
    expect(await readFile(join(folder, "c01_tiktok.mp4"), "utf8")).toBe("video tiktok");
    const text = await readFile(join(folder, "clips.txt"), "utf8");
    expect(text.startsWith("﻿")).toBe(true);
    expect(text).toContain("আমার গল্প");
    expect(existsSync(join(folder, "c01_tiktok.mp4.tmp"))).toBe(false);
  });

  it.each([
    ["আমার প্রজেক্ট: পর্ব ১?", "আমার প্রজেক্ট পর্ব ১"],
    ["मेरा वीडियो / भाग 2.", "मेरा वीडियो भाग 2"],
    ['Talk <final> "v2"', "Talk final v2"],
    ["CON", "Clips"],
    ["   ", "Clips"],
  ])("makes a safe default export folder name from %j", (name, expected) => {
    expect(safeFolderName(name)).toBe(expected);
  });

  it("says what's wrong for a missing project, clip or render", async () => {
    const clips = service();
    expect(await clips.get("nope", "c01")).toEqual({ ok: false, message: MESSAGES.noProject });
    expect(await clips.get(projectId, "c99")).toEqual({ ok: false, message: MESSAGES.noClip });
    expect(await clips.exportClips(projectId, ["c99"], join(root, "out"))).toEqual({ ok: false, message: MESSAGES.noRender("c99") });
  });
});
