import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LANGUAGES } from "@shared/languages";
import type { LanguageCode } from "@shared/languages";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { isTranscribeError } from "./transcribeError";
import { attachPunctuation, createOpenAiTranscriber, createTranscriber } from "./transcription";

const RECORDED = join(import.meta.dirname, "..", "..", "..", "fixtures", "recorded", "transcribe");
const KEY = "sk-test-1234567890abcdef";

let root: string;
let wavPath: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "clipper-cloud-"));
  wavPath = join(root, "01.wav.tmp");
  await writeFile(wavPath, Buffer.from("RIFF....WAVEfake audio"));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function recorded(language: LanguageCode) {
  return readFile(join(RECORDED, `openai-verbose-${language}.json`), "utf8");
}

type Reply = { status: number; body?: string; headers?: Record<string, string> } | Error;
type Request = { url: string; init: RequestInit; form: FormData };

// replays canned responses in order and keeps every request for assertions
function fakeFetch(replies: Reply[]) {
  const requests: Request[] = [];
  const queue = [...replies];
  async function doFetch(input: string | URL | globalThis.Request, init?: RequestInit) {
    requests.push({ url: String(input), init: init ?? {}, form: init?.body as FormData });
    const reply = queue.shift();
    if (!reply) throw new Error("no more replies");
    if (reply instanceof Error) throw reply;
    return new Response(reply.body ?? "", { status: reply.status, headers: reply.headers });
  }
  return { fetch: doFetch as typeof fetch, requests };
}

function transcriber(fake: ReturnType<typeof fakeFetch>, sleeps: number[] = []) {
  return createOpenAiTranscriber({
    id: "openai-compatible:api.groq.com",
    label: "api.groq.com",
    baseUrl: "https://api.groq.com/openai/v1/",
    model: "whisper-large-v3",
    key: KEY,
    fetch: fake.fetch,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
  });
}

function transcribe(target: ReturnType<typeof transcriber>, language: LanguageCode = "bn", signal = new AbortController().signal) {
  return target.transcribeChunk({ wavPath, language, prompt: LANGUAGES[language].whisperPrompt, signal, onProgress: () => {} });
}

describe("createOpenAiTranscriber with recorded responses", () => {
  it.each(["bn", "en", "hi"] as const)("posts the chunk with language %s explicitly and returns punctuated words (R1, R12)", async (language) => {
    const fake = fakeFetch([{ status: 200, body: await recorded(language) }]);
    const target = transcriber(fake);
    expect(target).toMatchObject({ id: "openai-compatible:api.groq.com", model: "whisper-large-v3", maxParallel: 3 });

    const { words, warnings } = await transcribe(target, language);

    expect(warnings).toEqual([]);
    const [request] = fake.requests;
    expect(request?.url).toBe("https://api.groq.com/openai/v1/audio/transcriptions");
    expect(request?.init.method).toBe("POST");
    expect(new Headers(request?.init.headers).get("authorization")).toBe(`Bearer ${KEY}`);
    expect(request?.form.get("language")).toBe(LANGUAGES[language].whisperCode);
    expect(request?.form.get("model")).toBe("whisper-large-v3");
    expect(request?.form.get("prompt")).toBe(LANGUAGES[language].whisperPrompt);
    expect(request?.form.get("response_format")).toBe("verbose_json");
    expect(request?.form.getAll("timestamp_granularities[]")).toEqual(["word"]);
    const file = request?.form.get("file") as File;
    expect(Buffer.from(await file.arrayBuffer()).toString()).toBe("RIFF....WAVEfake audio");

    const text = words.map((word) => word.w).join(" ");
    const expected = {
      bn: "আজ আমরা ভিডিও বানানো নিয়ে কথা বলব। প্রথমে, একটা ভালো hook দরকার।",
      en: "Today we're going to talk about short videos. First, pick a strong hook!",
      hi: "आज हम वीडियो बनाने के बारे में बात करेंगे। पहले, एक अच्छा hook चाहिए।",
    };
    expect(text).toBe(expected[language]);
    expect(words[0]).toMatchObject({ s: expect.any(Number), e: expect.any(Number) });
  });

  it("retries a 429 after the backoff, honouring Retry-After, then succeeds (R5)", async () => {
    const fake = fakeFetch([
      { status: 429, body: '{"error":{"message":"slow down"}}' },
      { status: 429, headers: { "retry-after": "7" } },
      { status: 200, body: await recorded("en") },
    ]);
    const sleeps: number[] = [];
    const { words } = await transcribe(transcriber(fake, sleeps), "en");
    expect(words).toHaveLength(13);
    expect(fake.requests).toHaveLength(3);
    expect(sleeps).toEqual([1000, 7000]);
  });

  it("retries 5xx and network errors 3 times with exponential backoff, then fails (R5)", async () => {
    const fake = fakeFetch([{ status: 502 }, new TypeError("fetch failed"), { status: 503 }, { status: 500 }]);
    const sleeps: number[] = [];
    const error = await transcribe(transcriber(fake, sleeps)).catch((caught: unknown) => caught);
    expect(isTranscribeError(error, "failed")).toBe(true);
    expect((error as Error).message).toBe("api.groq.com returned HTTP 500 after 3 retries");
    expect(fake.requests).toHaveLength(4);
    expect(sleeps).toEqual([1000, 2000, 4000]);
  });

  it.each([401, 403])("fails at once on %i: API key rejected", async (status) => {
    const fake = fakeFetch([{ status, body: `{"error":{"message":"Invalid API Key ${KEY}"}}` }]);
    const error = await transcribe(transcriber(fake)).catch((caught: unknown) => caught);
    expect(isTranscribeError(error, "auth")).toBe(true);
    expect((error as Error).message).toBe("API key rejected");
    expect(fake.requests).toHaveLength(1);
  });

  it("reports 413 as too-large so the stage can split the chunk", async () => {
    const error = await transcribe(transcriber(fakeFetch([{ status: 413 }]))).catch((caught: unknown) => caught);
    expect(isTranscribeError(error, "too-large")).toBe(true);
  });

  it("fails on another 4xx with the service's message, key scrubbed", async () => {
    const fake = fakeFetch([{ status: 400, body: `{"error":{"message":"model not found for key ${KEY}"}}` }]);
    const error = await transcribe(transcriber(fake)).catch((caught: unknown) => caught);
    expect((error as Error).message).toBe("api.groq.com returned HTTP 400: model not found for key ***");
    expect((error as Error).message).not.toContain(KEY);
  });

  it("fails on malformed JSON instead of throwing a parse error", async () => {
    const error = await transcribe(transcriber(fakeFetch([{ status: 200, body: "{ not json" }]))).catch((caught: unknown) => caught);
    expect(isTranscribeError(error, "failed")).toBe(true);
    expect((error as Error).message).toBe("api.groq.com returned a response Clipper can't read");
  });

  it("fails with a hint when the model returns no word timestamps", async () => {
    const error = await transcribe(transcriber(fakeFetch([{ status: 200, body: '{"text":"hello"}' }]))).catch((caught: unknown) => caught);
    expect((error as Error).message).toMatch(/didn't return word timestamps/);
  });

  it("stops waiting and rejects when the job is cancelled during the backoff", async () => {
    const controller = new AbortController();
    const fake = fakeFetch([{ status: 503 }, { status: 200, body: await recorded("bn") }]);
    const target = createOpenAiTranscriber({ id: "x", label: "x", baseUrl: "http://x", model: "m", key: KEY, fetch: fake.fetch });
    const running = transcribe(target, "bn", controller.signal);
    setTimeout(() => controller.abort(), 50);
    await expect(running).rejects.toMatchObject({ name: "AbortError" });
    expect(fake.requests).toHaveLength(1);
  });
});

describe("attachPunctuation (R12)", () => {
  it("takes the punctuation after each word from the full text, in order", () => {
    const words = attachPunctuation(
      [
        { word: "Hi", start: 0, end: 0.2 },
        { word: "there", start: 0.2, end: 0.5 },
        { word: "I", start: 0.6, end: 0.7 },
        { word: "said", start: 0.7, end: 0.9 },
        { word: "hi", start: 0.9, end: 1.0 },
      ],
      " Hi, there... I said: \"hi\"!",
    );
    expect(words.map((word) => word.w)).toEqual(["Hi,", "there...", "I", "said:", 'hi"!']); // the quote stays, so the "!" still ends the sentence
  });

  it("matches whole words only, so a Bangla word isn't found inside a longer one", () => {
    const words = attachPunctuation(
      [
        { word: "কর", start: 0, end: 0.3 },
        { word: "করে", start: 0.3, end: 0.6 },
      ],
      "কর, করে।",
    );
    expect(words.map((word) => word.w)).toEqual(["কর,", "করে।"]);
  });

  it("keeps a word that isn't in the text as it is, and carries on", () => {
    const words = attachPunctuation(
      [
        { word: "नमस्ते", start: 0, end: 0.4 },
        { word: "दोस्तों", start: 0.4, end: 0.8 },
        { word: "आज", start: 1, end: 1.2 },
      ],
      "नमस्ते! आज।",
    );
    expect(words.map((word) => word.w)).toEqual(["नमस्ते!", "दोस्तों", "आज।"]);
  });
});

describe("createTranscriber", () => {
  it("builds whisper.cpp for whisper-local with the model file from the models folder", () => {
    const target = createTranscriber({ id: "local", kind: "whisper-local", model: "large-v3-turbo" }, { whisperCli: "whisper-cli.exe", modelsDir: root });
    expect(target).toMatchObject({ id: "whisper-local", model: "large-v3-turbo", maxParallel: 1 });
  });

  it("builds the cloud transcriber with the config's id and model; without a key it fails as auth, sending nothing", async () => {
    const config = { id: "groq", kind: "openai-compatible-transcription" as const, label: "Groq", baseUrl: "https://api.groq.com/openai/v1", model: "whisper-large-v3" };
    expect(createTranscriber(config, { whisperCli: "", modelsDir: root, key: KEY })).toMatchObject({ id: "groq", model: "whisper-large-v3", maxParallel: 3 });
    const fake = fakeFetch([]);
    const keyless = createTranscriber(config, { whisperCli: "", modelsDir: root, fetch: fake.fetch });
    const error = await keyless.transcribeChunk({ wavPath, language: "en", signal: new AbortController().signal, onProgress: () => {} }).catch((caught: unknown) => caught);
    expect(isTranscribeError(error, "auth")).toBe(true);
    expect((error as Error).message).toBe("No API key set for Groq");
    expect(fake.requests).toEqual([]);
  });
});
