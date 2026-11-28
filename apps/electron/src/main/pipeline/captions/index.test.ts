import { readFile, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Clip, Preset, PresetId, Word } from "@shared/schemas";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { silentLogger } from "../log";
import { createProject, readManifest, writeJsonAtomic } from "../project";
import type { ProjectPaths } from "../project";
import { createRunner } from "../runner";
import { parseAss } from "./ass";
import { createCaptionsStage, MESSAGES } from ".";

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "clipper-captions-stage-"));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

function preset(id: PresetId, bottom: number, side: number): Preset {
  return { id, label: id, width: 1080, height: 1920, maxFps: 30, minDurationSec: 5, maxDurationSec: 90, loudnessLUFS: -14, captionSafe: { top: 200, bottom, side } };
}

const PRESETS = [preset("youtube-shorts", 420, 60), preset("tiktok", 480, 80), preset("facebook-reels", 999, 999)];

const WORDS: Word[] = [
  { w: "Before.", s: 0, e: 0.5 },
  { w: "Nobody", s: 1, e: 1.3 },
  { w: "tells", s: 1.4, e: 1.7 },
  { w: "you.", s: 1.8, e: 2.1 },
  { w: "{Really}", s: 2.2, e: 2.6 },
  { w: "After.", s: 5, e: 5.5 },
];

function clip(id: string, start: number, end: number): Clip {
  return { id, candidateId: id, start, end, firstSegment: 1, lastSegment: 2, title: "t", hook: "h", total: 70, flags: [] };
}

async function projectWith(presets: PresetId[], files: { transcript?: boolean; clips?: Clip[] } = {}, captionStyle?: string) {
  const sourcePath = join(root, "source.mp4");
  await writeFile(sourcePath, "not really a video");
  const { paths } = await createProject({
    root: join(root, "projects"),
    sourcePath,
    language: "en",
    settings: { clipCount: 3, minSec: 1, maxSec: 60, presets, ...(captionStyle ? { captionStyle } : {}) },
  });
  if (files.transcript !== false) {
    await writeJsonAtomic(paths.transcript, { schemaVersion: 1, language: "en", provider: "fake", model: "base", durationSec: 10, words: WORDS, scriptCheck: { ok: true }, warnings: [] });
  }
  await writeJsonAtomic(paths.clips, { schemaVersion: 1, clips: files.clips ?? [clip("c01", 0.85, 2.9), clip("c02", 4.9, 5.8)] });
  return paths;
}

async function captions(paths: ProjectPaths) {
  const runner = createRunner({ stages: [createCaptionsStage({ presets: PRESETS })], log: silentLogger });
  return runner.run(paths.dir, { signal: new AbortController().signal });
}

describe("captions stage", () => {
  it("writes one .ass per clip with the clip's words on clip time", async () => {
    const paths = await projectWith(["youtube-shorts", "tiktok"]);
    const result = await captions(paths);

    expect(result.ok).toBe(true);
    const first = parseAss(await readFile(paths.captions("c01"), "utf8"));
    expect(first.events).toEqual([
      { start: 0.15, end: 1.35, style: "Caption", lines: ["Nobody tells you."] },
      { start: 1.35, end: 2.05, style: "Caption", lines: ["{Really}"] },
    ]);
    // the largest safe zone of the project's platforms, so one file suits them all
    expect(first.styles[0]).toMatchObject({ marginV: 480, marginL: 80, marginR: 80 });
    const second = parseAss(await readFile(paths.captions("c02"), "utf8"));
    expect(second.events.map((event) => event.lines)).toEqual([["After."]]);
    expect((await readManifest(paths, silentLogger)).clips.c01?.captions?.outputs).toEqual(["stages/captions/c01.ass"]);
  });

  it("puts captions on the seam for a split clip and at the bottom otherwise (SPEC-080)", async () => {
    const paths = await projectWith(["youtube-shorts"]);
    const crop = { width: 960, height: 852, y: 0, keyframes: [{ t: 0, x: 0 }] };
    await writeJsonAtomic(paths.reframe("c01"), { schemaVersion: 1, layout: "split", sourceWidth: 1920, sourceHeight: 1080, crops: [crop, { ...crop, keyframes: [{ t: 0, x: 960 }] }] });
    await writeJsonAtomic(paths.reframe("c02"), { schemaVersion: 1, layout: "fit-blur", sourceWidth: 1920, sourceHeight: 1080, crops: [] });
    expect((await captions(paths)).ok).toBe(true);
    expect(parseAss(await readFile(paths.captions("c01"), "utf8")).styles[0]?.alignment).toBe(5);
    expect(parseAss(await readFile(paths.captions("c02"), "utf8")).styles[0]?.alignment).toBe(2);
  });

  it("uses the project's caption style, and the default with one warning for an unknown id (R9)", async () => {
    const styles = {
      schemaVersion: 1 as const,
      default: "bold-pop",
      styles: [
        { id: "bold-pop", label: "Bold pop", fontSize: 76, text: "FFFFFF", outline: "000000", outlineWidth: 7, box: null, highlight: "FFD60A" },
        { id: "boxed", label: "Boxed", fontSize: 68, text: "FFFFFF", outline: "000000", outlineWidth: 0, box: { colour: "000000", opacity: 0.65, padding: 14 }, highlight: "FFD60A" },
      ],
    };
    const run = async (captionStyle: string | undefined) => {
      const paths = await projectWith(["youtube-shorts"], {}, captionStyle);
      const warnings: string[] = [];
      const log = { ...silentLogger, warn: (message: string) => warnings.push(message) };
      const runner = createRunner({ stages: [createCaptionsStage({ presets: PRESETS, captionStyles: styles })], log });
      expect((await runner.run(paths.dir, { signal: new AbortController().signal })).ok).toBe(true);
      return { ass: parseAss(await readFile(paths.captions("c01"), "utf8")), warnings };
    };
    expect((await run("boxed")).ass.styles[0]?.fontSize).toBe(68);
    const fallback = await run("neon");
    expect(fallback.ass.styles[0]?.fontSize).toBe(76);
    expect(fallback.warnings).toEqual(['The caption style "neon" no longer exists, so captions use "Bold pop".']);
    // bold-pop lights words: one event per word on c01's page
    expect((await run(undefined)).ass.events.length).toBe(4);
  });

  it("fails with a clear message when the transcript is missing", async () => {
    const paths = await projectWith(["youtube-shorts"], { transcript: false });
    const result = await captions(paths);
    expect(JSON.stringify(result)).toContain(MESSAGES.noTranscript);
  });

  it("fails with a clear message when no preset is known", async () => {
    const paths = await projectWith(["instagram-reels"]);
    const result = await captions(paths);
    expect(JSON.stringify(result)).toContain(MESSAGES.noPresets);
  });
});
