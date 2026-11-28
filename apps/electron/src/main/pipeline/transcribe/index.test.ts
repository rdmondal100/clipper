import { existsSync } from "node:fs";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { LANGUAGES } from "@shared/languages";
import type { LanguageCode } from "@shared/languages";
import { ProjectSchema, TranscriptSchema } from "@shared/schemas";
import type { Word } from "@shared/schemas";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { TranscribeError } from "../../ai/transcribeError";
import type { Transcriber } from "../../ai/types";
import type { Logger } from "../log";
import { silentLogger } from "../log";
import { createProject, readJsonFile, readManifest, writeJsonAtomic } from "../project";
import type { ProjectPaths } from "../project";
import { createRunner } from "../runner";
import type { RunResult } from "../runner";
import { createTranscribeStage } from ".";
import { wavHeader } from "./wav";

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "clipper-transcribe-"));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

// a project with ingest's outputs in place: probe, loudness (quiet dips where asked) and a short WAV
async function ingestedProject(language: LanguageCode, durationSec: number, dips: number[] = []) {
  const sourcePath = join(root, `source-${language}.mp4`);
  await writeFile(sourcePath, "not really a video");
  const { paths } = await createProject({
    root: join(root, "projects"),
    sourcePath,
    language,
    settings: { clipCount: 3, minSec: 20, maxSec: 60, presets: ["youtube-shorts"] },
  });
  await writeJsonAtomic(paths.probe, {
    schemaVersion: 1,
    durationSec,
    container: "mov,mp4,m4a,3gp,3g2,mj2",
    sizeBytes: 18,
    video: { streamIndex: 0, width: 1920, height: 1080, fps: 30, codec: "h264", rotation: 0 },
    audio: { streamIndex: 1, codec: "aac", sampleRate: 48000, channels: 2 },
  });
  const dbfs = Array.from({ length: Math.ceil(durationSec / 0.5) }, () => -20);
  for (const second of dips) dbfs[Math.floor(second / 0.5)] = -60;
  await writeJsonAtomic(paths.loudness, { schemaVersion: 1, windowSec: 0.5, dbfs });
  // two seconds of samples are enough: slices past the end of the data are valid, empty WAVs
  await writeFile(paths.audio, Buffer.concat([wavHeader(16000, 64000), Buffer.alloc(64000)]));
  return paths;
}

type Call = { label: string; language: LanguageCode; prompt?: string; signal: AbortSignal };
type Respond = (call: Call) => Promise<{ words: Word[]; warnings: string[] }>;

const SAMPLE: Record<LanguageCode, string[]> = {
  bn: ["আজ", "আমরা", "কথা", "বলব।"],
  en: ["Today", "we", "talk", "shorts."],
  hi: ["आज", "हम", "बात", "करेंगे।"],
};

// words 1 s apart from 1 s into the slice, so offsets show up clearly
function wordsFor(texts: string[]): Word[] {
  return texts.map((w, index) => ({ w, s: 1 + index, e: 1.6 + index }));
}

function fakeTranscriber(options: { model?: string; maxParallel?: number; respond?: Respond } = {}) {
  const calls: Call[] = [];
  let running = 0;
  let maxRunning = 0;
  const transcriber: Transcriber = {
    id: "fake",
    model: options.model ?? "base",
    maxParallel: options.maxParallel ?? 1,
    async transcribeChunk(input) {
      const label = basename(input.wavPath, ".wav.tmp");
      expect(existsSync(input.wavPath)).toBe(true); // the slice exists while the transcriber runs
      const call = { label, language: input.language, prompt: input.prompt, signal: input.signal };
      calls.push(call);
      running += 1;
      maxRunning = Math.max(maxRunning, running);
      try {
        input.onProgress(0.5);
        if (options.respond) return await options.respond(call);
        return { words: wordsFor(SAMPLE[input.language]), warnings: [] };
      } finally {
        running -= 1;
      }
    },
  };
  return { transcriber, calls, maxRunning: () => maxRunning };
}

async function transcribe(paths: ProjectPaths, transcriber: Transcriber, options: { signal?: AbortSignal; log?: Logger } = {}) {
  const runner = createRunner({ stages: [createTranscribeStage({ transcriber })], log: options.log ?? silentLogger });
  const result = await runner.run(paths.dir, { signal: options.signal ?? new AbortController().signal });
  const transcript = await readJsonFile(paths.transcript, TranscriptSchema, silentLogger);
  return { result, transcript };
}

function ok(result: RunResult) {
  if (!result.ok) throw new Error(`run failed: ${JSON.stringify(result)}`);
}

// waits until the job is cancelled, then rejects the way a killed whisper-cli does
function hangUntilAborted(signal: AbortSignal) {
  return new Promise<never>((_resolve, reject) => {
    if (signal.aborted) reject(signal.reason);
    signal.addEventListener("abort", () => reject(signal.reason));
  });
}

describe("transcribe stage", () => {
  it.each(["bn", "en", "hi"] as const)("writes a valid %s transcript on the full timeline, passing the language and prompt", async (language) => {
    const paths = await ingestedProject(language, 700, [570]);
    const fake = fakeTranscriber();
    const { result, transcript } = await transcribe(paths, fake.transcriber);

    ok(result);
    expect(transcript).toMatchObject({ schemaVersion: 1, language, provider: "fake", model: "base", durationSec: 700, scriptCheck: { ok: true }, warnings: [] });
    // chunk 2 starts at the dip (570.25 s): its words are offset by that much
    expect(transcript?.words).toEqual([
      ...wordsFor(SAMPLE[language]),
      ...wordsFor(SAMPLE[language]).map((word) => ({ ...word, s: word.s + 570.25, e: word.e + 570.25 })),
    ]);
    transcript?.words.forEach((word, index, all) => {
      expect(word.e).toBeGreaterThan(word.s);
      if (index > 0) expect(word.s).toBeGreaterThanOrEqual(all[index - 1]!.e);
    });
    expect(JSON.stringify(transcript)).not.toContain("�");
    expect(fake.calls.map((call) => [call.label, call.language, call.prompt])).toEqual([
      ["01", language, LANGUAGES[language].whisperPrompt],
      ["02", language, LANGUAGES[language].whisperPrompt],
    ]);
    expect(existsSync(paths.transcribeChunks)).toBe(false); // R4: the chunk cache is gone once the transcript exists
    expect((await readManifest(paths, silentLogger)).stages.transcribe?.outputs).toEqual(["stages/transcript.json"]);
  });

  it("after a cancel during chunk 3 of 4, a rerun transcribes only chunks 3 and 4 (R4)", async () => {
    const paths = await ingestedProject("bn", 2000, [590, 1185, 1780]);
    const controller = new AbortController();
    // each chunk says something different, or four equal chunks would read as a repetition loop
    const distinct = async (call: Call) => ({ words: wordsFor([...SAMPLE.bn, `অংশ-${call.label}`]), warnings: [] });
    const first = fakeTranscriber({
      respond: async (call) => {
        if (call.label !== "03") return distinct(call);
        controller.abort(); // the user cancels while chunk 3 is running
        return hangUntilAborted(call.signal);
      },
    });
    const cancelled = await transcribe(paths, first.transcriber, { signal: controller.signal });
    expect(cancelled.result).toMatchObject({ ok: false, cancelled: true });
    expect((await readdir(paths.transcribeChunks)).sort()).toEqual(["01.json", "02.json"]); // the slice .tmp is gone

    const second = fakeTranscriber({ respond: distinct });
    const { result, transcript } = await transcribe(paths, second.transcriber);
    ok(result);
    expect(second.calls.map((call) => call.label)).toEqual(["03", "04"]);
    expect(transcript?.words.filter((word) => word.w.startsWith("অংশ")).map((word) => word.w)).toEqual(["অংশ-01", "অংশ-02", "অংশ-03", "অংশ-04"]);
  });

  it("ignores chunks cached for a different input, e.g. another model (R4)", async () => {
    const paths = await ingestedProject("hi", 1300, [590, 1185]);
    const controller = new AbortController();
    const first = fakeTranscriber({
      model: "small",
      respond: async (call) => {
        if (call.label === "01") return { words: wordsFor(SAMPLE.hi), warnings: [] };
        controller.abort();
        return hangUntilAborted(call.signal);
      },
    });
    await transcribe(paths, first.transcriber, { signal: controller.signal });
    expect(existsSync(join(paths.transcribeChunks, "01.json"))).toBe(true);

    const second = fakeTranscriber({ model: "large-v3-turbo" });
    ok((await transcribe(paths, second.transcriber)).result);
    expect(second.calls.map((call) => call.label)).toEqual(["01", "02", "03"]);
  });

  it("collapses a repetition loop with a warning (R8)", async () => {
    const paths = await ingestedProject("en", 120);
    const loop = Array.from({ length: 6 }, () => ["and", "so", "on"]).flat();
    const fake = fakeTranscriber({ respond: async () => ({ words: wordsFor(["Hello", ...loop, "bye."]), warnings: [] }) });
    const warnings: string[] = [];
    const { result, transcript } = await transcribe(paths, fake.transcriber, { log: { ...silentLogger, warn: (message) => warnings.push(message) } });
    ok(result);
    expect(transcript?.words.map((word) => word.w).join(" ")).toBe("Hello and so on bye.");
    expect(transcript?.warnings).toEqual(["Removed a phrase repeated 6 times at 0:02 (Whisper sometimes loops)."]);
    expect(warnings).toContain("Removed a phrase repeated 6 times at 0:02 (Whisper sometimes loops).");
  });

  it("warns but succeeds when the script check fails, e.g. Hindi in a Bangla project (R10)", async () => {
    const paths = await ingestedProject("bn", 90);
    const fake = fakeTranscriber({ respond: async () => ({ words: wordsFor(SAMPLE.hi), warnings: [] }) });
    const { result, transcript } = await transcribe(paths, fake.transcriber);
    ok(result);
    expect(transcript?.scriptCheck).toEqual({ ok: false, reason: expect.stringMatching(/another script/) });
    expect(transcript?.warnings).toEqual([expect.stringMatching(/^The transcript doesn't look like Bangla\. Check the project language\./)]);
  });

  it("succeeds with a warning when there is no speech at all", async () => {
    const paths = await ingestedProject("en", 90);
    const fake = fakeTranscriber({ respond: async () => ({ words: [], warnings: [] }) });
    const { result, transcript } = await transcribe(paths, fake.transcriber);
    ok(result);
    expect(transcript).toMatchObject({ words: [], scriptCheck: { ok: false }, warnings: ["No speech was found in this video."] });
  });

  it("keeps a transcriber warning once, however many chunks report it", async () => {
    const paths = await ingestedProject("hi", 1300, [590, 1185]);
    const fake = fakeTranscriber({ respond: async () => ({ words: wordsFor(SAMPLE.hi), warnings: ["prompt skipped"] }) });
    const { transcript } = await transcribe(paths, fake.transcriber);
    expect(transcript?.warnings).toEqual(["prompt skipped"]);
  });

  it("splits a chunk the service calls too large and puts the halves back on the timeline", async () => {
    const paths = await ingestedProject("en", 200, [95]);
    const fake = fakeTranscriber({
      respond: async (call) => {
        if (call.label === "01") throw new TranscribeError("too-large", "too large");
        return { words: wordsFor([call.label]), warnings: [] };
      },
    });
    const { result, transcript } = await transcribe(paths, fake.transcriber);
    ok(result);
    expect(fake.calls.map((call) => call.label)).toEqual(["01", "01a", "01b"]);
    expect(transcript?.words).toEqual([
      { w: "01a", s: 1, e: 1.6 },
      { w: "01b", s: 96.25, e: 96.85 }, // the cut is the quiet window at 95 s
    ]);
  });

  it("fails when even a short piece is too large", async () => {
    const paths = await ingestedProject("en", 90);
    const fake = fakeTranscriber({ respond: async () => Promise.reject(new TranscribeError("too-large", "too large")) });
    const { result } = await transcribe(paths, fake.transcriber);
    expect(result).toMatchObject({ ok: false, stage: "transcribe", message: "fake rejects even 45 s of audio as too large" });
  });

  it("runs up to maxParallel chunks at once (R5)", async () => {
    const paths = await ingestedProject("en", 2900, [590, 1185, 1780, 2375]);
    const fake = fakeTranscriber({
      maxParallel: 3,
      respond: async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
        return { words: wordsFor(SAMPLE.en), warnings: [] };
      },
    });
    ok((await transcribe(paths, fake.transcriber)).result);
    expect(fake.calls).toHaveLength(5);
    expect(fake.maxRunning()).toBe(3);
  });

  it("stops the other chunks and fails with the first error, e.g. a rejected key", async () => {
    const paths = await ingestedProject("en", 1900, [590, 1185, 1780]);
    const aborted: string[] = [];
    const started = new Set<string>();
    const fake = fakeTranscriber({
      maxParallel: 3,
      respond: async (call) => {
        started.add(call.label);
        if (call.label === "02") {
          // fail only once 01 and 03 are running; under load they may not have started yet
          for (let tries = 0; tries < 400 && !(started.has("01") && started.has("03")); tries += 1) await sleep(5);
          throw new TranscribeError("auth", "API key rejected");
        }
        await hangUntilAborted(call.signal).catch((error: unknown) => {
          aborted.push(call.label);
          throw error;
        });
        return { words: [], warnings: [] };
      },
    });
    const { result, transcript } = await transcribe(paths, fake.transcriber);
    expect(result).toMatchObject({ ok: false, stage: "transcribe", message: "API key rejected" });
    expect(aborted.sort()).toEqual(["01", "03"]);
    expect(fake.calls.map((call) => call.label)).not.toContain("04");
    expect(transcript).toBeUndefined();
  });

  it("fails clearly when ingest's outputs are missing", async () => {
    const paths = await ingestedProject("en", 90);
    await rm(paths.loudness);
    const { result } = await transcribe(paths, fakeTranscriber().transcriber);
    expect(result).toMatchObject({ ok: false, message: "The ingest results are missing or damaged. Run ingest again (--force ingest)." });
  });

  it("reports progress per chunk with a chunk note (the runner throttles these, so the stage is called directly)", async () => {
    const paths = await ingestedProject("bn", 1300, [590, 1185]);
    const stage = createTranscribeStage({ transcriber: fakeTranscriber().transcriber });
    const updates: Array<[number, string | undefined]> = [];
    const project = (await readJsonFile(paths.project, ProjectSchema, silentLogger))!;
    await stage.run({ dir: paths, project, signal: new AbortController().signal, log: silentLogger, inputHash: "h", progress: (fraction, note) => updates.push([fraction, note]) });
    expect(updates[0]).toEqual([0, "chunk 1/3"]);
    expect(updates.map(([, note]) => note)).toContain("chunk 2/3");
    expect(updates.at(-1)).toEqual([1, "chunk 3/3"]);
    const fractions = updates.map(([fraction]) => fraction);
    expect(fractions).toEqual([...fractions].sort((a, b) => a - b)); // never backwards
  });

  it("puts language, provider, model and prompt in the input hash", () => {
    const stage = createTranscribeStage({ transcriber: fakeTranscriber({ model: "small" }).transcriber });
    const project = { language: "bn" } as Parameters<typeof stage.settingsKey>[0];
    expect(stage.settingsKey(project)).toEqual({ language: "bn", provider: "fake", model: "small", prompt: LANGUAGES.bn.whisperPrompt });
  });
});
