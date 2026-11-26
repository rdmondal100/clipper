import { createServer } from "node:http";
import type { IncomingHttpHeaders, Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { LlmProviderConfig } from "@shared/schemas";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import type { Logger } from "../pipeline/log";
import { createStructuredAI, defaultTimeoutMs } from "./llm";
import type { LlmDeps } from "./llm";

type Kind = LlmProviderConfig["kind"];
type Seen = { method: string; path: string; headers: IncomingHttpHeaders; body: Record<string, unknown> };
type Reply = { status?: number; headers?: Record<string, string>; body: unknown; delayMs?: number };
type Responder = Reply | ((seen: Seen) => Reply);

const KINDS: Kind[] = ["ollama", "openai-compatible", "anthropic", "openai", "google"];
const KEY = "sk-test-SECRET-key-1234";
const Answer = z.object({ id: z.number().int(), title: z.string() });
const GOOD = '{"id":2,"title":"নদীর ধারে"}';

const servers: Server[] = [];

afterEach(async () => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

// a local server that records requests and answers from a queue
async function fakeServer() {
  const seen: Seen[] = [];
  const queue: Responder[] = [];
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const text = Buffer.concat(chunks).toString("utf8");
    const request: Seen = { method: req.method ?? "", path: req.url ?? "", headers: req.headers, body: text ? JSON.parse(text) : {} };
    seen.push(request);
    const next = queue.shift() ?? { status: 500, body: { error: { message: "no reply queued" } } };
    const reply = typeof next === "function" ? next(request) : next;
    if (reply.delayMs) await new Promise((resolve) => setTimeout(resolve, reply.delayMs));
    if (res.destroyed) return;
    res.writeHead(reply.status ?? 200, { "content-type": "application/json", ...reply.headers });
    res.end(typeof reply.body === "string" ? reply.body : JSON.stringify(reply.body));
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { origin, seen, reply: (...replies: Responder[]) => queue.push(...replies) };
}

// a port nothing listens on
async function closedPort() {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  await new Promise((resolve) => server.close(resolve));
  return `http://127.0.0.1:${port}`;
}

// cloud SDKs call their real hosts; send those requests to the fake server instead
function via(origin: string): typeof fetch {
  return (input, init) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    return fetch(`${origin}${url.pathname}${url.search}`, init);
  };
}

function configFor(kind: Kind, origin: string): LlmProviderConfig {
  switch (kind) {
    case "ollama":
      return { id: "ollama", kind, baseUrl: origin, model: "qwen3:8b", contextTokens: 16384 };
    case "openai-compatible":
      return { id: "lms", kind, label: "LM Studio", baseUrl: `${origin}/v1`, model: "local-model", contextTokens: 8192 };
    case "anthropic":
      return { id: "anthropic", kind, model: "claude-sonnet-4-5", contextTokens: 200000 };
    case "openai":
      return { id: "openai", kind, model: "gpt-4.1-mini", contextTokens: 128000 };
    case "google":
      return { id: "google", kind, model: "gemini-2.5-flash", contextTokens: 1000000 };
  }
}

const PATHS: Record<Kind, string> = {
  ollama: "/api/chat",
  "openai-compatible": "/v1/chat/completions",
  anthropic: "/v1/messages",
  openai: "/v1/responses",
  google: "/v1beta/models/gemini-2.5-flash:generateContent",
};

// a successful answer carrying `text`, in each provider's own wire format
function answer(kind: Kind, text: string): Responder {
  return (seen) => {
    switch (kind) {
      case "ollama":
        return {
          body: {
            model: "qwen3:8b",
            created_at: "2026-11-26T00:00:00Z",
            done: true,
            done_reason: "stop",
            message: { role: "assistant", content: text },
            prompt_eval_count: 120,
            eval_count: 30,
          },
        };
      case "openai-compatible":
        return {
          body: {
            id: "chatcmpl-1",
            object: "chat.completion",
            created: 1764115200,
            model: "local-model",
            choices: [{ index: 0, message: { role: "assistant", content: text }, finish_reason: "stop" }],
            usage: { prompt_tokens: 120, completion_tokens: 30, total_tokens: 150 },
          },
        };
      case "anthropic": {
        // Anthropic answers with a forced "json" tool on some models and plain text on others
        const tool = Array.isArray(seen.body.tools) && (seen.body.tools as Array<{ name?: string }>).some((item) => item.name === "json");
        let input: unknown;
        try {
          input = JSON.parse(text);
        } catch {
          input = { unparseable: text };
        }
        return {
          body: {
            id: "msg_1",
            type: "message",
            role: "assistant",
            model: "claude-sonnet-4-5",
            content: tool ? [{ type: "tool_use", id: "toolu_1", name: "json", input }] : [{ type: "text", text }],
            stop_reason: tool ? "tool_use" : "end_turn",
            stop_sequence: null,
            usage: { input_tokens: 120, output_tokens: 30 },
          },
        };
      }
      case "openai":
        return {
          body: {
            id: "resp_1",
            object: "response",
            created_at: 1764115200,
            status: "completed",
            model: "gpt-4.1-mini",
            output: [{ type: "message", id: "msg_1", role: "assistant", status: "completed", content: [{ type: "output_text", text, annotations: [] }] }],
            usage: { input_tokens: 120, output_tokens: 30, total_tokens: 150, input_tokens_details: { cached_tokens: 0 }, output_tokens_details: { reasoning_tokens: 0 } },
            incomplete_details: null,
          },
        };
      case "google":
        return {
          body: {
            candidates: [{ content: { role: "model", parts: [{ text }] }, finishReason: "STOP", index: 0 }],
            usageMetadata: { promptTokenCount: 120, candidatesTokenCount: 30, totalTokenCount: 150 },
            modelVersion: "gemini-2.5-flash",
          },
        };
    }
  };
}

// the same reply, sent only after a while
function delayed(responder: Responder, delayMs: number): Responder {
  return (seen) => ({ ...(typeof responder === "function" ? responder(seen) : responder), delayMs });
}

function error(status: number, message: string, headers?: Record<string, string>): Reply {
  return { status, headers, body: { error: { message, type: "error" } } };
}

function recordingLog() {
  const lines: Array<{ level: string; message: string; data?: unknown }> = [];
  const at = (level: string) => (message: string, data?: unknown) => lines.push({ level, message, data });
  const log: Logger = { debug: at("debug"), info: at("info"), warn: at("warn"), error: at("error") };
  return { log, lines };
}

async function setup(kind: Kind, deps: Partial<LlmDeps> = {}) {
  const server = await fakeServer();
  const sleeps: number[] = [];
  const ai = createStructuredAI(configFor(kind, server.origin), {
    key: KEY,
    fetch: via(server.origin),
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    ...deps,
  });
  return { ...server, ai, sleeps };
}

function ask(ai: ReturnType<typeof createStructuredAI>, signal = new AbortController().signal) {
  return ai.generate({ system: "You pick clips.", prompt: "Pick one.", schema: Answer, temperature: 0.2, maxOutputTokens: 300, signal });
}

describe.each(KINDS)("createStructuredAI: %s", (kind) => {
  it("returns the parsed object and token usage", async () => {
    const { ai, reply, seen } = await setup(kind);
    reply(answer(kind, GOOD));
    const result = await ask(ai);
    expect(result).toEqual({ ok: true, value: { id: 2, title: "নদীর ধারে" }, usage: { inputTokens: 120, outputTokens: 30 } });
    expect(seen).toHaveLength(1);
    expect(seen[0]!.path).toBe(PATHS[kind]);
    expect(JSON.stringify(seen[0]!.body)).toContain("You pick clips.");
  });

  it("maps 401 to auth without retrying", async () => {
    const { ai, reply, seen, sleeps } = await setup(kind);
    reply(error(401, "invalid api key"));
    const result = await ask(ai);
    expect(result).toMatchObject({ ok: false, kind: "auth" });
    expect(seen).toHaveLength(1);
    expect(sleeps).toEqual([]);
  });

  it("retries a 429 and then succeeds", async () => {
    const { ai, reply, seen, sleeps } = await setup(kind);
    reply(error(429, "slow down"), answer(kind, GOOD));
    const result = await ask(ai);
    expect(result).toMatchObject({ ok: true, value: { id: 2 } });
    expect(seen).toHaveLength(2);
    expect(sleeps).toEqual([1000]);
  });

  it("returns invalid-output, not a throw, for malformed JSON", async () => {
    const { ai, reply } = await setup(kind);
    reply(answer(kind, '{"id": 2, "title": "নদ'));
    expect(await ask(ai)).toMatchObject({ ok: false, kind: "invalid-output" });
  });

  it("returns invalid-output when the output doesn't match the schema", async () => {
    const { ai, reply } = await setup(kind);
    reply(answer(kind, '{"id":"two","title":7}'));
    expect(await ask(ai)).toMatchObject({ ok: false, kind: "invalid-output" });
  });

  it("returns other for a response body that isn't JSON", async () => {
    const { ai, reply } = await setup(kind);
    reply({ body: "<html>proxy error</html>" });
    expect(await ask(ai)).toMatchObject({ ok: false, kind: "other" });
  });
});

describe("createStructuredAI: requests", () => {
  it("gives Ollama the context size, temperature and output limit inside options (R2)", async () => {
    const { ai, reply, seen } = await setup("ollama");
    reply(answer("ollama", GOOD));
    await ask(ai);
    const body = seen[0]!.body as { options?: Record<string, unknown>; format?: { properties?: object }; stream?: boolean; messages?: unknown[] };
    expect(body.options).toMatchObject({ num_ctx: 16384, temperature: 0.2, num_predict: 300 });
    expect(Object.keys(body.format?.properties ?? {})).toEqual(["id", "title"]);
    expect(body.stream).toBe(false);
    expect(body.messages?.[0]).toEqual({ role: "system", content: "You pick clips." });
  });

  it("asks OpenAI-compatible servers for a JSON schema", async () => {
    const { ai, reply, seen } = await setup("openai-compatible");
    reply(answer("openai-compatible", GOOD));
    await ask(ai);
    expect(seen[0]!.body.response_format).toMatchObject({ type: "json_schema" });
    expect(seen[0]!.headers.authorization).toBe(`Bearer ${KEY}`);
  });

  it("sends each cloud key in that provider's header", async () => {
    const headers: Partial<Record<Kind, string | string[] | undefined>> = {};
    for (const kind of ["anthropic", "openai", "google"] as const) {
      const { ai, reply, seen } = await setup(kind);
      reply(answer(kind, GOOD));
      await ask(ai);
      headers[kind] = { anthropic: seen[0]!.headers["x-api-key"], openai: seen[0]!.headers.authorization, google: seen[0]!.headers["x-goog-api-key"] }[kind];
    }
    expect(headers).toEqual({ anthropic: KEY, openai: `Bearer ${KEY}`, google: KEY });
  });

  it("lets an OpenAI-compatible server run without a key", async () => {
    const { ai, reply, seen } = await setup("openai-compatible", { key: undefined });
    reply(answer("openai-compatible", GOOD));
    expect(await ask(ai)).toMatchObject({ ok: true });
    expect(seen[0]!.headers.authorization).toBeUndefined();
  });
});

describe("createStructuredAI: errors (R3)", () => {
  it.each(["anthropic", "openai", "google"] as const)("fails %s with auth before sending anything when there is no key", async (kind) => {
    const { ai, seen } = await setup(kind, { key: undefined });
    const result = await ask(ai);
    expect(result).toMatchObject({ ok: false, kind: "auth" });
    expect(result.ok ? "" : result.message).toMatch(/No API key/);
    expect(seen).toEqual([]);
  });

  it("says Ollama isn't running when nothing listens, without retrying", async () => {
    const sleeps: number[] = [];
    const ai = createStructuredAI({ id: "o", kind: "ollama", baseUrl: await closedPort(), model: "m", contextTokens: 8192 }, { sleep: async (ms) => void sleeps.push(ms) });
    const result = await ask(ai);
    expect(result).toMatchObject({ ok: false, kind: "unreachable" });
    expect(result.ok ? "" : result.message).toContain("Ollama isn't running");
    expect(sleeps).toEqual([]);
  });

  it("names an unreachable OpenAI-compatible server by its label", async () => {
    const ai = createStructuredAI({ id: "l", kind: "openai-compatible", label: "LM Studio", baseUrl: `${await closedPort()}/v1`, model: "m", contextTokens: 8192 }, {});
    const result = await ask(ai);
    expect(result).toMatchObject({ ok: false, kind: "unreachable" });
    expect(result.ok ? "" : result.message).toContain("LM Studio");
  });

  it("gives up on a 429 after 3 retries as rate-limit, with backoff and Retry-After capped at 60 s", async () => {
    const { ai, reply, seen, sleeps } = await setup("openai");
    reply(error(429, "slow"), error(429, "slow", { "retry-after": "7" }), error(429, "slow", { "retry-after": "600" }), error(429, "slow"));
    expect(await ask(ai)).toMatchObject({ ok: false, kind: "rate-limit" });
    expect(seen).toHaveLength(4);
    expect(sleeps).toEqual([1000, 7000, 60000]);
  });

  it("retries 5xx, Anthropic's 529 included, and reports other when it keeps failing", async () => {
    const { ai, reply, seen, sleeps } = await setup("anthropic");
    reply(error(529, "overloaded"), error(503, "down"), error(500, "oops"), error(502, "bad gateway"));
    const result = await ask(ai);
    expect(result).toMatchObject({ ok: false, kind: "other" });
    expect(result.ok ? "" : result.message).toContain("HTTP 502");
    expect(seen).toHaveLength(4);
    expect(sleeps).toEqual([1000, 2000, 4000]);
  });

  it.each([
    ["openai", error(400, "This model's maximum context length is 128000 tokens. However, your messages resulted in 130000 tokens.")],
    ["anthropic", { status: 400, body: { type: "error", error: { type: "invalid_request_error", message: "prompt is too long: 210000 tokens > 200000 maximum" } } }],
    ["google", { status: 400, body: { error: { code: 400, message: "The input token count (1200000) exceeds the maximum number of tokens allowed (1000000).", status: "INVALID_ARGUMENT" } } }],
  ] as const)("maps %s's context error to context-overflow", async (kind, reply) => {
    const server = await setup(kind);
    server.reply(reply);
    expect(await ask(server.ai)).toMatchObject({ ok: false, kind: "context-overflow" });
  });

  it("explains a model Ollama doesn't have", async () => {
    const { ai, reply } = await setup("ollama");
    reply({ status: 404, body: { error: 'model "qwen3:8b" not found, try pulling it first' } });
    const result = await ask(ai);
    expect(result).toMatchObject({ ok: false, kind: "other" });
    expect(result.ok ? "" : result.message).toContain("ollama pull qwen3:8b");
  });

  it("scrubs the key from a message the service echoes back (R6)", async () => {
    const { ai, reply } = await setup("openai");
    reply(error(400, `Project does not allow key ${KEY}`));
    const result = await ask(ai);
    expect(result).toMatchObject({ ok: false, kind: "other" });
    expect(JSON.stringify(result)).not.toContain(KEY);
    expect(result.ok ? "" : result.message).toContain("***");
  });

  it("logs the raw invalid output at debug only, shortened", async () => {
    const { log, lines } = recordingLog();
    const { ai, reply } = await setup("openai-compatible", { log });
    const raw = `not json ${"ক".repeat(5000)}`;
    reply(answer("openai-compatible", raw));
    expect(await ask(ai)).toMatchObject({ ok: false, kind: "invalid-output" });
    const withRaw = lines.filter((line) => JSON.stringify(line).includes("not json"));
    expect(withRaw.length).toBeGreaterThan(0);
    expect(withRaw.every((line) => line.level === "debug")).toBe(true);
    expect(JSON.stringify(withRaw).length).toBeLessThan(2000);
  });

  it("reports a timeout as other (R4)", async () => {
    const { ai, reply } = await setup("google", { timeoutMs: 100 });
    reply(delayed(answer("google", GOOD), 2000));
    const result = await ask(ai);
    expect(result).toMatchObject({ ok: false, kind: "other" });
    expect(result.ok ? "" : result.message).toMatch(/didn't answer within/);
  });

  it("throws the abort reason when the caller cancels", async () => {
    const { ai, reply } = await setup("anthropic");
    reply({ status: 200, body: {}, delayMs: 2000 });
    const controller = new AbortController();
    const reason = new Error("cancelled by user");
    setTimeout(() => controller.abort(reason), 50);
    await expect(ask(ai, controller.signal)).rejects.toBe(reason);
  });
});

describe("defaultTimeoutMs (R4)", () => {
  it("gives local providers 180 s and cloud ones 90 s", () => {
    expect(defaultTimeoutMs({ id: "o", kind: "ollama", baseUrl: "http://192.168.1.5:11434", model: "m", contextTokens: 1 })).toBe(180_000);
    expect(defaultTimeoutMs({ id: "l", kind: "openai-compatible", label: "LM Studio", baseUrl: "http://localhost:1234/v1", model: "m", contextTokens: 1 })).toBe(180_000);
    expect(defaultTimeoutMs({ id: "g", kind: "openai-compatible", label: "Groq", baseUrl: "https://api.groq.com/openai/v1", model: "m", contextTokens: 1 })).toBe(90_000);
    expect(defaultTimeoutMs({ id: "a", kind: "anthropic", model: "m", contextTokens: 1 })).toBe(90_000);
  });
});
