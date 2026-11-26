import { readFile } from "node:fs/promises";
import { setTimeout as sleepFor } from "node:timers/promises";
import { LANGUAGES, normalizeText } from "@shared/languages";
import { OpenAiTranscriptionSchema } from "@shared/schemas";
import type { Word } from "@shared/schemas";
import { createWhisperTranscriber, whisperModelPath } from "../media/whisper";
import { TranscribeError } from "./transcribeError";
import type { Transcriber, TranscriptionProviderConfig } from "./types";

type Fetch = typeof fetch;
type Sleep = (ms: number, signal: AbortSignal) => Promise<unknown>;

type OpenAiTranscriberDeps = {
  id: string;
  label: string; // shown in messages, e.g. "api.groq.com"
  baseUrl: string; // e.g. https://api.groq.com/openai/v1
  model: string;
  key: string;
  fetch?: Fetch; // tests replay recorded responses
  sleep?: Sleep; // tests skip the backoff waits
  timeoutMs?: number;
};

type TranscriberDeps = {
  whisperCli: string;
  modelsDir: string;
  key?: string; // cloud only; never logged. Missing: the transcriber fails with "auth" when used
  fetch?: Fetch;
  threads?: number;
};

type CloudWord = { word: string; start: number; end: number };

const RETRIES = 3; // R5
const BASE_DELAY_MS = 1000;
const MAX_RETRY_AFTER_MS = 60_000;
const TIMEOUT_MS = 5 * 60_000;
const MAX_SKIP = 40; // characters a word may sit ahead of the last match in the full text
const WORD_CHAR = /[\p{L}\p{M}\p{N}]/u;
const PUNCTUATION = /\p{P}/u; // includes । and ॥

// SPEC-110 R6: nothing the service echoes back may carry the key into a message or log
function scrub(text: string, key: string) {
  return key === "" ? text : text.split(key).join("***");
}

function isWordChar(char: string | undefined) {
  return char !== undefined && WORD_CHAR.test(char);
}

// where `word` appears whole (not inside a longer word) in `text`, at most MAX_SKIP after `from`
function findWord(text: string, word: string, from: number) {
  for (let at = text.indexOf(word, from); at >= 0 && at - from <= MAX_SKIP; at = text.indexOf(word, at + 1)) {
    if (!isWordChar(text[at - 1]) && !isWordChar(text[at + word.length])) return at;
  }
  return -1;
}

// R12: word timestamps come without punctuation; take what follows each word in the full text
function attachPunctuation(words: CloudWord[], text: string): Word[] {
  const full = normalizeText(text);
  let cursor = 0;
  return words.map((item) => {
    const word = normalizeText(item.word);
    const at = word === "" ? -1 : findWord(full, word, cursor);
    if (at < 0) return { w: word, s: item.start, e: item.end };
    let end = at + word.length;
    while (end < full.length && PUNCTUATION.test(full[end] ?? "")) end += 1;
    cursor = end;
    return { w: full.slice(at, end), s: item.start, e: item.end };
  });
}

function retryDelay(response: Response | undefined, attempt: number) {
  const header = response?.headers.get("retry-after");
  const seconds = header ? Number(header) : Number.NaN;
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds * 1000, MAX_RETRY_AFTER_MS);
  return BASE_DELAY_MS * 2 ** attempt; // 1, 2, 4 s
}

// the service's own explanation, short; OpenAI-style bodies are { error: { message } }
async function errorDetail(response: Response) {
  const body = await response.text().catch(() => "");
  let detail = body;
  try {
    const json = JSON.parse(body) as { error?: { message?: unknown } | string };
    const message = typeof json.error === "string" ? json.error : json.error?.message;
    if (typeof message === "string") detail = message;
  } catch {
    // not JSON: keep the text
  }
  return detail.replace(/\s+/g, " ").trim().slice(0, 200);
}

async function readWords(response: Response, label: string) {
  const unreadable = new TranscribeError("failed", `${label} returned a response Clipper can't read`);
  const json: unknown = await response.json().catch(() => {
    throw unreadable;
  });
  const parsed = OpenAiTranscriptionSchema.safeParse(json);
  if (!parsed.success) throw unreadable;
  if (!parsed.data.words) {
    throw new TranscribeError("failed", `${label} didn't return word timestamps. Pick a model that supports them (e.g. whisper-large-v3).`);
  }
  return attachPunctuation(parsed.data.words, parsed.data.text);
}

function isRetryable(status: number) {
  return status === 429 || status >= 500;
}

// SPEC-040: Groq, OpenAI or any server with the OpenAI /audio/transcriptions endpoint
function createOpenAiTranscriber(deps: OpenAiTranscriberDeps): Transcriber {
  const doFetch = deps.fetch ?? fetch;
  const sleep: Sleep = deps.sleep ?? ((ms, signal) => sleepFor(ms, undefined, { signal }));
  const url = `${deps.baseUrl.replace(/\/+$/, "")}/audio/transcriptions`;
  const timeoutMs = deps.timeoutMs ?? TIMEOUT_MS;

  async function send(audio: Buffer, language: Parameters<Transcriber["transcribeChunk"]>[0]["language"], prompt: string | undefined, signal: AbortSignal) {
    const form = new FormData();
    form.append("file", new Blob([new Uint8Array(audio)], { type: "audio/wav" }), "audio.wav");
    form.append("model", deps.model);
    form.append("language", LANGUAGES[language].whisperCode); // R1
    if (prompt) form.append("prompt", prompt); // R2
    form.append("response_format", "verbose_json");
    form.append("timestamp_granularities[]", "word");
    form.append("temperature", "0");
    return doFetch(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${deps.key}` },
      body: form,
      signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
    });
  }

  return {
    id: deps.id,
    model: deps.model,
    maxParallel: 3, // R5
    async transcribeChunk({ wavPath, language, prompt, signal }) {
      if (deps.key === "") throw new TranscribeError("auth", `No API key set for ${deps.label}`);
      const audio = await readFile(wavPath);
      for (let attempt = 0; ; attempt += 1) {
        let response: Response | undefined;
        let problem = "";
        try {
          response = await send(audio, language, prompt, signal);
        } catch (error) {
          signal.throwIfAborted();
          const timedOut = error instanceof Error && error.name === "TimeoutError";
          problem = timedOut ? `${deps.label} didn't answer within ${Math.round(timeoutMs / 1000)} s` : `Can't reach ${deps.label}`;
        }
        if (response) {
          if (response.ok) return { words: await readWords(response, deps.label), warnings: [] };
          const { status } = response;
          if (status === 401 || status === 403) throw new TranscribeError("auth", "API key rejected");
          if (status === 413) throw new TranscribeError("too-large", `${deps.label} says this piece of audio is too large`);
          if (!isRetryable(status)) {
            throw new TranscribeError("failed", `${deps.label} returned HTTP ${status}: ${scrub(await errorDetail(response), deps.key)}`);
          }
          await response.body?.cancel().catch(() => {}); // free the connection before waiting
          problem = status === 429 ? `${deps.label} kept rate-limiting requests (HTTP 429)` : `${deps.label} returned HTTP ${status}`;
        }
        if (attempt === RETRIES) throw new TranscribeError("failed", `${problem} after ${RETRIES} retries`);
        await sleep(retryDelay(response, attempt), signal);
      }
    },
  };
}

// SPEC-110: the one place that turns a stored provider config into a Transcriber
function createTranscriber(config: TranscriptionProviderConfig, deps: TranscriberDeps): Transcriber {
  if (config.kind === "whisper-local") {
    return createWhisperTranscriber({
      bin: deps.whisperCli,
      model: config.model,
      modelPath: whisperModelPath(deps.modelsDir, config.model),
      threads: deps.threads,
    });
  }
  return createOpenAiTranscriber({ id: config.id, label: config.label, baseUrl: config.baseUrl, model: config.model, key: deps.key ?? "", fetch: deps.fetch });
}

export { attachPunctuation, createOpenAiTranscriber, createTranscriber };
export type { OpenAiTranscriberDeps, TranscriberDeps };
