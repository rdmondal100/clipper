import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { LANGUAGES } from "@shared/languages";
import type { LanguageCode } from "@shared/languages";
import { TranscriptSchema } from "@shared/schemas";
import type { Transcript } from "@shared/schemas";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTranscriber } from "../../ai";
import { runTool } from "../../media";
import { createWhisperTranscriber, whisperModelPath } from "../../media/whisper";
import { createPipeline } from "..";
import { silentLogger } from "../log";
import { createProject, readJsonFile } from "../project";

// SPEC-040 integration: the real whisper-cli; skipped when the binaries or a model are missing
const APP_DIR = join(import.meta.dirname, "..", "..", "..", "..");
const EXE = process.platform === "win32" ? ".exe" : "";
const BIN_DIR = process.env.CLIPPER_BIN_DIR ? resolve(process.env.CLIPPER_BIN_DIR) : join(APP_DIR, "resources", "bin", "win-x64");
const MODELS_DIR = join(APP_DIR, "resources", "models");
const bins = {
  ffmpeg: join(BIN_DIR, `ffmpeg${EXE}`),
  ffprobe: join(BIN_DIR, `ffprobe${EXE}`),
  whisperCli: join(BIN_DIR, `whisper-cli${EXE}`),
  ytDlp: join(BIN_DIR, `yt-dlp${EXE}`),
};
const HAVE_BINS = existsSync(bins.ffmpeg) && existsSync(bins.ffprobe) && existsSync(bins.whisperCli);
// the smallest model on disk is enough to prove the plumbing
const SMOKE_MODEL = ["tiny", "base", "small", "large-v3-turbo", "medium", "large-v3"].find((model) => existsSync(whisperModelPath(MODELS_DIR, model)));
const SETTINGS = { clipCount: 3, minSec: 20, maxSec: 60, presets: ["youtube-shorts" as const] };

function expectWellFormed(transcript: Transcript | undefined, language: LanguageCode) {
  expect(transcript?.language).toBe(language);
  const words = transcript?.words ?? [];
  words.forEach((word, index) => {
    expect(word.e).toBeGreaterThan(word.s);
    if (index > 0) expect(word.s).toBeGreaterThanOrEqual(words[index - 1]!.e);
    expect(word.w).toBe(word.w.normalize("NFC"));
  });
  expect(JSON.stringify(transcript)).not.toContain("�");
}

describe.skipIf(!HAVE_BINS || !SMOKE_MODEL)("transcribe with the real whisper-cli (skipped without binaries and a model)", () => {
  let root: string;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "clipper-whisper-it-"));
  });

  afterAll(async () => {
    if (root) await rm(root, { recursive: true, force: true });
  });

  it("runs ingest then transcribe under a Bangla/Hindi folder name, with the stock (ANSI) whisper-cli too (R11)", async () => {
    // a folder name whisper-cli 1.9.5 can't read in its arguments: the stage must never pass it
    const projects = join(root, "প্রকল্প परियोजना");
    await mkdir(projects);
    const source = join(root, "tone.mp4");
    const made = await runTool(bins.ffmpeg, [
      "-hide_banner", "-nostdin", "-v", "error", "-y",
      "-f", "lavfi", "-i", "testsrc2=size=160x120:rate=10", "-f", "lavfi", "-i", "sine=frequency=300:sample_rate=16000",
      "-t", "61", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", source,
    ]);
    expect(made.exitCode).toBe(0);
    const { paths } = await createProject({ root: projects, sourcePath: source, language: "bn", settings: SETTINGS });

    const transcriber = createWhisperTranscriber({ bin: bins.whisperCli, model: SMOKE_MODEL!, modelPath: whisperModelPath(MODELS_DIR, SMOKE_MODEL!) });
    const pipeline = createPipeline({ bins, fontsDir: "", modelsDir: MODELS_DIR, presets: [], transcriber, log: silentLogger });
    const result = await pipeline.run(paths.dir, { to: "transcribe", signal: new AbortController().signal });

    expect(result).toMatchObject({ ok: true, ran: [{ stage: "ingest" }, { stage: "transcribe" }] });
    const transcript = await readJsonFile(paths.transcript, TranscriptSchema, silentLogger);
    expect(transcript).toMatchObject({ provider: "whisper-local", model: SMOKE_MODEL, durationSec: expect.closeTo(61, 0) });
    expectWellFormed(transcript, "bn");
    expect(existsSync(paths.transcribeChunks)).toBe(false);
  }, 180_000);
});

// SPEC-040 acceptance: the 60–90 s fixture per language with the registry's model for it
describe.each(["bn", "en", "hi"] as const)("fixture %s/short.mp4 (skipped until the fixture and its model exist)", (language) => {
  const video = join(APP_DIR, "fixtures", language, "short.mp4");
  const model = LANGUAGES[language].recommendedWhisperModel;
  const ready = HAVE_BINS && existsSync(video) && existsSync(whisperModelPath(MODELS_DIR, model));

  it.skipIf(!ready)("gives a transcript valid by schema, monotonic, in the right script, without U+FFFD", async () => {
    const root = await mkdtemp(join(tmpdir(), `clipper-fixture-${language}-`));
    try {
      const { paths } = await createProject({ root, sourcePath: video, language, settings: SETTINGS });
      const transcriber = createTranscriber({ id: "whisper-local", kind: "whisper-local", model }, { whisperCli: bins.whisperCli, modelsDir: MODELS_DIR });
      const pipeline = createPipeline({ bins, fontsDir: "", modelsDir: MODELS_DIR, presets: [], transcriber, log: silentLogger });
      const result = await pipeline.run(paths.dir, { to: "transcribe", signal: new AbortController().signal });
      expect(result.ok).toBe(true);
      const transcript = await readJsonFile(paths.transcript, TranscriptSchema, silentLogger);
      expectWellFormed(transcript, language);
      expect(transcript?.words.length).toBeGreaterThan(20);
      expect(transcript?.scriptCheck).toEqual({ ok: true });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 900_000);
});
