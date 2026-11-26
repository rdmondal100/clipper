import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { LanguageCode } from "@shared/languages";
import { SegmentsSchema } from "@shared/schemas";
import type { Word } from "@shared/schemas";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { silentLogger } from "../log";
import { createProject, readJsonFile, readManifest, writeJsonAtomic } from "../project";
import type { ProjectPaths } from "../project";
import { createRunner } from "../runner";
import { createSegmentStage, MESSAGES } from ".";

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "clipper-segment-"));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const SAMPLE: Record<LanguageCode, string[]> = {
  bn: ["আজ", "আমরা", "কথা", "বলব।", "তারপর", "বাজারে", "যাব।"],
  en: ["Today", "we", "talk", "shorts.", "Then", "we", "shop."],
  hi: ["आज", "हम", "बात", "करेंगे।", "फिर", "बाजार", "जाएँगे।"],
};

// 0.3 s words, 0.1 s apart
function wordsFor(texts: string[]): Word[] {
  return texts.map((w, index) => ({ w, s: Math.round(index * 4) / 10, e: Math.round(index * 4 + 3) / 10 }));
}

// a project whose transcribe stage has already written transcript.json
async function transcribedProject(language: LanguageCode, words: Word[] | undefined) {
  const sourcePath = join(root, `source-${language}.mp4`);
  await writeFile(sourcePath, "not really a video");
  const { paths } = await createProject({
    root: join(root, "projects"),
    sourcePath,
    language,
    settings: { clipCount: 3, minSec: 20, maxSec: 60, presets: ["youtube-shorts"] },
  });
  if (words) {
    await writeJsonAtomic(paths.transcript, {
      schemaVersion: 1,
      language,
      provider: "fake",
      model: "base",
      durationSec: 10,
      words,
      scriptCheck: words.length > 0 ? { ok: true } : { ok: false, reason: "No words were transcribed" },
      warnings: [],
    });
  }
  return paths;
}

async function segment(paths: ProjectPaths) {
  const runner = createRunner({ stages: [createSegmentStage()], log: silentLogger });
  const result = await runner.run(paths.dir, { signal: new AbortController().signal });
  const segments = await readJsonFile(paths.segments, SegmentsSchema, silentLogger);
  return { result, segments };
}

describe("segment stage", () => {
  it.each(["bn", "en", "hi"] as const)("writes a valid segments.json for a %s transcript", async (language) => {
    const paths = await transcribedProject(language, wordsFor(SAMPLE[language]));
    const { result, segments } = await segment(paths);

    expect(result.ok).toBe(true);
    expect(segments?.segments).toEqual([
      { id: 0, start: 0, end: 1.5, text: SAMPLE[language].slice(0, 4).join(" "), firstWord: 0, lastWord: 3 },
      { id: 1, start: 1.6, end: 2.7, text: SAMPLE[language].slice(4).join(" "), firstWord: 4, lastWord: 6 },
    ]);
    expect((await readManifest(paths, silentLogger)).stages.segment?.outputs).toEqual(["stages/segments.json"]);
  });

  it("fails with a clear message when the transcript is missing", async () => {
    const paths = await transcribedProject("bn", undefined);
    const { result, segments } = await segment(paths);
    expect(result).toMatchObject({ ok: false, stage: "segment", message: MESSAGES.noTranscript });
    expect(segments).toBeUndefined();
  });

  it("fails with a clear message when the transcript is damaged", async () => {
    const paths = await transcribedProject("hi", undefined);
    await writeFile(paths.transcript, '{"schemaVersion": 1, "words": "nope"}');
    const { result } = await segment(paths);
    expect(result).toMatchObject({ ok: false, stage: "segment", message: MESSAGES.noTranscript });
  });

  it("stops the job when no speech was found", async () => {
    const paths = await transcribedProject("en", []);
    const { result, segments } = await segment(paths);
    expect(result).toMatchObject({ ok: false, stage: "segment", message: MESSAGES.noSpeech });
    expect(segments).toBeUndefined();
  });

  it("keys its cache on the project language", () => {
    const stage = createSegmentStage();
    expect(stage).toMatchObject({ name: "segment", perClip: false, readsSource: false });
    const project = (language: LanguageCode) => ({ language }) as Parameters<typeof stage.settingsKey>[0];
    expect(stage.settingsKey(project("bn"))).not.toEqual(stage.settingsKey(project("en")));
  });
});
