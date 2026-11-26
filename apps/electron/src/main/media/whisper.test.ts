import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LANGUAGES } from "@shared/languages";
import type { LanguageCode } from "@shared/languages";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { isTranscribeError } from "../ai/transcribeError";
import type { ToolOptions, ToolResult } from "./process";
import { createWhisperTranscriber, parseWhisperJson, PROBE_NAME, tokensToWords, whisperArgs, whisperModelPath } from "./whisper";

const RECORDED = join(import.meta.dirname, "..", "..", "..", "fixtures", "recorded", "transcribe", "whisper-cli-1.9.5-en.json");

type Token = { bytes: Buffer; from: number; to: number; p?: number };

// whisper-cli's -ojf layout, written byte for byte the way whisper.cpp does: token text unescaped
// except for quotes and backslashes, so half a UTF-8 character lands in the file as raw bytes
function whisperJson(segments: Token[][]) {
  const parts: Buffer[] = [Buffer.from('{\n\t"params": {"language": "bn"},\n\t"transcription": [\n')];
  segments.forEach((tokens, segmentIndex) => {
    const from = tokens[0]?.from ?? 0;
    const to = tokens.at(-1)?.to ?? 0;
    parts.push(Buffer.from(`\t\t{"offsets": {"from": ${from}, "to": ${to}}, "tokens": [\n`));
    tokens.forEach((token, index) => {
      parts.push(Buffer.from('\t\t\t{"text": "'), token.bytes);
      parts.push(Buffer.from(`", "offsets": {"from": ${token.from}, "to": ${token.to}}, "id": 1, "p": ${token.p ?? 0.9}}${index < tokens.length - 1 ? "," : ""}\n`));
    });
    parts.push(Buffer.from(`\t\t]}${segmentIndex < segments.length - 1 ? "," : ""}\n`));
  });
  parts.push(Buffer.from("\t]\n}\n"));
  return Buffer.concat(parts);
}

function utf8(text: string) {
  return Buffer.from(text, "utf8");
}

// split a word's bytes inside a character: the case R6 is about
function splitBytes(text: string, at: number[]) {
  const bytes = utf8(text);
  const cuts = [0, ...at, bytes.length];
  return cuts.slice(1).map((end, index) => bytes.subarray(cuts[index], end));
}

describe("whisperArgs", () => {
  it.each(["bn", "en", "hi"] as const)("passes -l %s explicitly, full JSON output, progress and the prompt (R1, R2)", (language) => {
    const args = whisperArgs({ model: "../../models/ggml-base.bin", input: "01.wav.tmp", outBase: "01.wav.tmp.whisper", language, prompt: LANGUAGES[language].whisperPrompt, threads: 6 });
    expect(args).toEqual([
      "-m", "../../models/ggml-base.bin",
      "-f", "01.wav.tmp",
      "-l", LANGUAGES[language].whisperCode,
      "-t", "6",
      "-ojf",
      "-of", "01.wav.tmp.whisper",
      "-np",
      "-pp",
      "--prompt", LANGUAGES[language].whisperPrompt,
    ]);
  });

  it("leaves --prompt out when there is none", () => {
    expect(whisperArgs({ model: "m.bin", input: "a.wav", outBase: "a", language: "en", threads: 4 })).not.toContain("--prompt");
  });

  it("names model files the way whisper.cpp publishes them", () => {
    expect(whisperModelPath(join("x", "models"), "large-v3-turbo")).toBe(join("x", "models", "ggml-large-v3-turbo.bin"));
  });
});

describe("parseWhisperJson + tokensToWords", () => {
  it("reads real whisper-cli 1.9.5 output: words with times, punctuation kept, special tokens skipped", async () => {
    const words = tokensToWords(parseWhisperJson(await readFile(RECORDED)));
    expect(words.slice(0, 3)).toEqual([
      { w: "Today", s: 0.11, e: 0.39, p: expect.any(Number) },
      { w: "we", s: 0.39, e: 0.54, p: expect.any(Number) },
      { w: "are", s: 0.54, e: 0.71, p: expect.any(Number) },
    ]);
    const text = words.map((word) => word.w).join(" ");
    expect(text).toBe("Today we are going to talk about how to make short videos. First, pick a strong look. Then, keep every sentence short and clear. Finally, end with a question so people comment.");
    expect(text).not.toMatch(/\[_/);
    const videos = words.find((word) => word.w === "videos.");
    expect(videos).toMatchObject({ s: 3.55, e: 3.83 }); // a zero-length token; the "." token's end extends the word
    for (const word of words) expect(word.p).toBeGreaterThan(0);
  });

  it("joins token bytes before decoding, so Bangla split inside a letter comes out whole (R6)", () => {
    // "বাংলা" is 15 bytes; cut after byte 4 and 8, both inside a character
    const [a, b, c] = splitBytes(" বাংলা", [5, 9]);
    const output = parseWhisperJson(
      whisperJson([
        [
          { bytes: utf8("[_BEG_]"), from: 0, to: 0 },
          { bytes: utf8(" আমি"), from: 0, to: 400 },
          { bytes: a!, from: 400, to: 500 },
          { bytes: b!, from: 500, to: 600 },
          { bytes: c!, from: 600, to: 900 },
          { bytes: utf8(" বলি"), from: 900, to: 1200 },
          { bytes: utf8(" ।"), from: 1200, to: 1250 }, // the danda as its own token joins "বলি"
          { bytes: utf8("[_TT_60]"), from: 1250, to: 1250 },
        ],
      ]),
    );
    const words = tokensToWords(output);
    expect(words.map((word) => word.w)).toEqual(["আমি", "বাংলা", "বলি।"]);
    expect(words[1]).toMatchObject({ s: 0.4, e: 0.9 });
    expect(words[2]).toMatchObject({ s: 0.9, e: 1.25 });
    expect(JSON.stringify(words)).not.toContain("�");
  });

  it("does the same for Hindi, with a conjunct split across tokens (R6)", () => {
    const [a, b] = splitBytes(" नमस्ते", [8]); // inside स्
    const words = tokensToWords(
      parseWhisperJson(
        whisperJson([
          [
            { bytes: a!, from: 0, to: 300 },
            { bytes: b!, from: 300, to: 700 },
            { bytes: utf8(" दोस्तों"), from: 700, to: 1100 },
            { bytes: utf8("।"), from: 1100, to: 1150 },
          ],
          [{ bytes: utf8(" आज"), from: 1500, to: 1800 }],
        ]),
      ),
    );
    expect(words.map((word) => word.w)).toEqual(["नमस्ते", "दोस्तों।", "आज"]);
    expect(JSON.stringify(words)).not.toContain("�");
  });

  it("averages token probabilities per word and keeps English words in Hinglish as written", () => {
    const words = tokensToWords(
      parseWhisperJson(
        whisperJson([
          [
            { bytes: utf8(" मैं"), from: 0, to: 200, p: 0.9 },
            { bytes: utf8(" free"), from: 200, to: 400, p: 0.8 },
            { bytes: utf8("lancing"), from: 400, to: 700, p: 0.6 },
          ],
        ]),
      ),
    );
    expect(words).toEqual([
      { w: "मैं", s: 0, e: 0.2, p: 0.9 },
      { w: "freelancing", s: 0.2, e: 0.7, p: 0.7 },
    ]);
  });

  it("survives quotes, backslashes and raw control bytes in token text", () => {
    const words = tokensToWords(
      parseWhisperJson(
        whisperJson([
          [
            { bytes: utf8(' \\"Hi'), from: 0, to: 300 },
            { bytes: utf8('\\"'), from: 300, to: 350 },
            { bytes: Buffer.from(" new\nline"), from: 400, to: 800 },
          ],
        ]),
      ),
    );
    expect(words.map((word) => word.w)).toEqual(['"Hi"', "new line"]);
  });

  it("puts leading punctuation in front of the next word", () => {
    const words = tokensToWords(parseWhisperJson(whisperJson([[{ bytes: utf8(" -"), from: 0, to: 100 }, { bytes: utf8(" So"), from: 100, to: 300 }]])));
    expect(words).toEqual([{ w: "-So", s: 0.1, e: 0.3, p: 0.9 }]);
  });

  it("rejects output it can't read with a TranscribeError", () => {
    expect(() => parseWhisperJson(Buffer.from("not json"))).toThrow(/can't read/);
    expect(() => parseWhisperJson(Buffer.from('{"transcription": "nope"}'))).toThrow(/can't read/);
  });
});

describe("createWhisperTranscriber", () => {
  let root: string;
  let chunks: string;
  let modelPath: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "clipper-whisper-"));
    chunks = join(root, "project", "stages", "transcribe-chunks");
    await mkdir(chunks, { recursive: true });
    await mkdir(join(root, "models"));
    modelPath = join(root, "models", "ggml-base.bin");
    await writeFile(modelPath, "model");
    await writeFile(join(chunks, "01.wav.tmp"), "wav");
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  type Call = { args: string[]; options: ToolOptions };

  // stands in for whisper-cli: answers the UTF-8 probe, writes the JSON output, reports progress
  function fakeWhisper(behaviour: { utf8?: boolean; exitCodes?: number[]; output?: Buffer } = {}) {
    const calls: Call[] = [];
    const exitCodes = [...(behaviour.exitCodes ?? [0])];
    async function run(_bin: string, args: string[], options: ToolOptions = {}): Promise<ToolResult> {
      if (args[0] === "-f" && args[1] === PROBE_NAME) {
        const echoed = behaviour.utf8 ? PROBE_NAME : PROBE_NAME.replace(/[^\x20-\x7e]/g, "?");
        return { exitCode: 2, stdout: "", stderr: `error: input file not found '${echoed}'\n` };
      }
      calls.push({ args, options });
      const exitCode = exitCodes.shift() ?? 0;
      if (exitCode !== 0) return { exitCode, stdout: "", stderr: `whisper_init: loading model from '${modelPath}'\nboom\n` };
      options.onStderrLine?.("whisper_print_progress_callback: progress =  50%");
      options.onStderrLine?.("whisper_print_progress_callback: progress = 100%");
      const outBase = args[args.indexOf("-of") + 1]!;
      await writeFile(join(options.cwd ?? "", `${outBase}.json`), behaviour.output ?? whisperJson([[{ bytes: utf8(" নমস্কার।"), from: 0, to: 800 }]]));
      return { exitCode: 0, stdout: "", stderr: "" };
    }
    return { run, calls };
  }

  async function transcribe(fake: ReturnType<typeof fakeWhisper>, language: LanguageCode = "bn", extra: { modelPath?: string } = {}) {
    const transcriber = createWhisperTranscriber({ bin: "whisper-cli.exe", model: "base", modelPath: extra.modelPath ?? modelPath, threads: 4, run: fake.run });
    const progress: number[] = [];
    const result = await transcriber.transcribeChunk({
      wavPath: join(chunks, "01.wav.tmp"),
      language,
      prompt: LANGUAGES[language].whisperPrompt,
      signal: new AbortController().signal,
      onProgress: (fraction) => progress.push(fraction),
    });
    return { result, progress, transcriber };
  }

  it("runs in the chunk folder with relative ASCII names, reads the JSON and removes it (R11)", async () => {
    const fake = fakeWhisper({ utf8: true });
    const { result, progress, transcriber } = await transcribe(fake);
    expect(transcriber).toMatchObject({ id: "whisper-local", model: "base", maxParallel: 1 });
    expect(result).toEqual({ words: [{ w: "নমস্কার।", s: 0, e: 0.8, p: 0.9 }], warnings: [] });
    expect(progress).toEqual([0.5, 1]);
    const [call] = fake.calls;
    expect(call?.options.cwd).toBe(chunks);
    expect(call?.args.slice(2, 6)).toEqual(["-f", "01.wav.tmp", "-l", "bn"]);
    expect(call?.args).toContain(LANGUAGES.bn.whisperPrompt); // this build takes UTF-8
  });

  it("passes the model path relative to the chunk folder when that hides non-English folder names (R11)", async () => {
    const odd = join(root, "রিদয়", "models");
    await mkdir(odd, { recursive: true });
    const chunkDir = join(root, "রিদয়", "project", "chunks");
    await mkdir(chunkDir, { recursive: true });
    await writeFile(join(odd, "ggml-base.bin"), "model");
    await writeFile(join(chunkDir, "01.wav.tmp"), "wav");
    const fake = fakeWhisper({ utf8: false });
    const transcriber = createWhisperTranscriber({ bin: "whisper-cli.exe", model: "base", modelPath: join(odd, "ggml-base.bin"), threads: 4, run: fake.run });
    await transcriber.transcribeChunk({ wavPath: join(chunkDir, "01.wav.tmp"), language: "en", signal: new AbortController().signal, onProgress: () => {} });
    expect(fake.calls[0]?.args.slice(0, 2)).toEqual(["-m", join("..", "..", "models", "ggml-base.bin")]);
  });

  it("skips a Bangla/Hindi prompt with a warning when whisper-cli can't take UTF-8 arguments (R11)", async () => {
    for (const language of ["bn", "hi"] as const) {
      const fake = fakeWhisper({ utf8: false });
      const { result } = await transcribe(fake, language);
      expect(fake.calls[0]?.args).not.toContain("--prompt");
      expect(result.warnings).toEqual([`whisper-cli on this PC can't receive ${LANGUAGES[language].name} text in its arguments, so the punctuation hint was skipped (SPEC-040 R11).`]);
    }
    const english = fakeWhisper({ utf8: false });
    const { result } = await transcribe(english, "en");
    expect(english.calls[0]?.args).toContain(LANGUAGES.en.whisperPrompt); // ASCII arrives intact
    expect(result.warnings).toEqual([]);
  });

  it("fails with model-missing when the model file isn't there", async () => {
    const error = await transcribe(fakeWhisper(), "bn", { modelPath: join(root, "models", "ggml-large-v3-turbo.bin") }).catch((caught: unknown) => caught);
    expect(isTranscribeError(error, "model-missing")).toBe(true);
    expect((error as Error).message).toBe("Download the base model in Settings");
  });

  it("retries a crash once, then succeeds", async () => {
    const fake = fakeWhisper({ utf8: true, exitCodes: [3221225477, 0] });
    const { result } = await transcribe(fake);
    expect(fake.calls).toHaveLength(2);
    expect(result.words).toHaveLength(1);
  });

  it("fails after a second crash without the model path in the message", async () => {
    const fake = fakeWhisper({ utf8: true, exitCodes: [1, 1] });
    const error = await transcribe(fake).catch((caught: unknown) => caught);
    expect(isTranscribeError(error, "failed")).toBe(true);
    expect((error as Error).message).toBe("whisper-cli stopped twice on this part of the audio (exit code 1): whisper_init: loading model from '<model>' | boom");
    expect(fake.calls).toHaveLength(2);
  });
});
