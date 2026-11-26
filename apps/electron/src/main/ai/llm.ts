import { createAnthropic } from "@ai-sdk/anthropic";
import { createGoogle } from "@ai-sdk/google";
import { createOpenAI } from "@ai-sdk/openai";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { isLoopbackUrl, providerLabel } from "@shared/providers";
import type { LlmProviderConfig } from "@shared/schemas";
import { APICallError, generateText, NoObjectGeneratedError, NoOutputGeneratedError, Output } from "ai";
import type { LanguageModel } from "ai";
import { createOllama } from "ollama-ai-provider-v2";
import { silentLogger } from "../pipeline/log";
import type { Logger } from "../pipeline/log";
import { isRetryableStatus, realSleep, RETRIES, retryDelayMs } from "./retry";
import type { Sleep } from "./retry";
import { scrubSecrets } from "./scrub";
import type { AiErrorKind, StructuredAI } from "./types";

type LlmDeps = {
  key?: string; // cloud kinds need one; never logged (R6)
  fetch?: typeof fetch; // tests point the SDKs at a fake server
  timeoutMs?: number; // R4: defaults by provider
  sleep?: Sleep; // tests skip the backoff waits
  log?: Logger;
};

type GenerateRequest<T> = Parameters<StructuredAI["generate"]>[0] & { schema: { parse: (value: unknown) => T } };
type GenerateResult<T> = Awaited<ReturnType<StructuredAI["generate"]>> & ({ ok: false } | { ok: true; value: T });
type Failure = { ok: false; kind: AiErrorKind; message: string };
// one attempt either settles the call or asks for another try after a wait
type Outcome<T> = { result: GenerateResult<T> } | { retry: Failure; retryAfter: string | undefined };

const LOCAL_TIMEOUT_MS = 180_000; // R4
const CLOUD_TIMEOUT_MS = 90_000;
const RAW_LOG_CHARS = 500; // R3: invalid output goes to the debug log, shortened
const DETAIL_CHARS = 200;
const CONTEXT_ERROR = /context length|context window|maximum context|context_length_exceeded|too many tokens|prompt is too long|input is too long|exceeds the max(imum)? number of tokens|token count.*exceeds/i;
// Google answers a bad key with 400, not 401
const KEY_ERROR = /api key not valid|api_key_invalid|invalid api key|incorrect api key/i;

// R4: Ollama is slow wherever it runs; an OpenAI-compatible server is local only on this computer
function defaultTimeoutMs(config: LlmProviderConfig) {
  if (config.kind === "ollama") return LOCAL_TIMEOUT_MS;
  if (config.kind === "openai-compatible" && isLoopbackUrl(config.baseUrl)) return LOCAL_TIMEOUT_MS;
  return CLOUD_TIMEOUT_MS;
}

function needsKey(config: LlmProviderConfig) {
  return config.kind === "anthropic" || config.kind === "openai" || config.kind === "google";
}

// users paste http://localhost:11434, …/api or …/v1; the native API lives under /api
function ollamaApiUrl(baseUrl: string) {
  return `${baseUrl.replace(/\/+$/, "").replace(/\/(api|v1)$/, "")}/api`;
}

function languageModel(config: LlmProviderConfig, deps: LlmDeps): LanguageModel {
  const { key, fetch } = deps;
  switch (config.kind) {
    case "ollama":
      return createOllama({ baseURL: ollamaApiUrl(config.baseUrl), fetch })(config.model);
    case "openai-compatible":
      // LM Studio, vLLM, llama.cpp, Groq and OpenRouter all accept a json_schema response format
      return createOpenAICompatible({ name: "openai-compatible", baseURL: config.baseUrl, apiKey: key || undefined, fetch, supportsStructuredOutputs: true }).chatModel(config.model);
    case "anthropic":
      return createAnthropic({ apiKey: key ?? "", fetch })(config.model);
    case "openai":
      return createOpenAI({ apiKey: key ?? "", fetch })(config.model);
    case "google":
      return createGoogle({ apiKey: key ?? "", fetch })(config.model);
  }
}

// R2: Ollama's native API reads these only from `options`; top-level temperature is ignored
function providerOptions(config: LlmProviderConfig, request: { temperature?: number; maxOutputTokens?: number }) {
  if (config.kind !== "ollama") return undefined;
  const options: Record<string, number> = { num_ctx: config.contextTokens };
  if (request.temperature !== undefined) options.temperature = request.temperature;
  if (request.maxOutputTokens !== undefined) options.num_predict = request.maxOutputTokens;
  return { ollama: { options } };
}

// the service's own explanation, short: { error: { message } }, { error: "…" } or plain text
function errorDetail(error: APICallError) {
  let detail = error.responseBody ?? "";
  try {
    const json = JSON.parse(detail) as { error?: { message?: unknown } | string; message?: unknown };
    const message = typeof json.error === "string" ? json.error : (json.error?.message ?? json.message);
    if (typeof message === "string") detail = message;
  } catch {
    // not JSON: keep the text
  }
  return detail.replace(/\s+/g, " ").trim().slice(0, DETAIL_CHARS);
}

function findApiError(error: unknown): APICallError | undefined {
  for (let current = error; current instanceof Error; current = current.cause) {
    if (APICallError.isInstance(current)) return current;
  }
  return undefined;
}

// SPEC-110: the one place that turns a stored provider config into the pipeline's StructuredAI
function createStructuredAI(config: LlmProviderConfig, deps: LlmDeps): StructuredAI {
  const model = languageModel(config, deps);
  const label = providerLabel(config);
  const log = deps.log ?? silentLogger;
  const sleep = deps.sleep ?? realSleep;
  const timeoutMs = deps.timeoutMs ?? defaultTimeoutMs(config);
  const scrub = (text: string) => scrubSecrets(text, [deps.key]);
  const fail = (kind: AiErrorKind, message: string): Failure => ({ ok: false, kind, message: scrub(message) });

  // R3: what went wrong, in words a user can act on
  function classify<T>(error: unknown): Outcome<T> {
    const apiError = findApiError(error);
    if (apiError) {
      const status = apiError.statusCode;
      const detail = errorDetail(apiError);
      const said = detail ? `: ${detail}` : "";
      if (status === undefined) {
        const message =
          config.kind === "ollama"
            ? `Ollama isn't running at ${config.baseUrl}. Start it, or pick another provider.`
            : `Can't reach ${label}. Check the address and the internet connection.`;
        return { result: fail("unreachable", message) };
      }
      if (status === 401 || status === 403 || (status === 400 && KEY_ERROR.test(detail))) {
        return { result: fail("auth", `${label} rejected the API key (HTTP ${status})`) };
      }
      const retryAfter = apiError.responseHeaders?.["retry-after"];
      if (status === 429) return { retry: fail("rate-limit", `${label} kept rate-limiting requests (HTTP 429)`), retryAfter };
      if (isRetryableStatus(status)) return { retry: fail("other", `${label} returned HTTP ${status}${said}`), retryAfter };
      if (CONTEXT_ERROR.test(detail)) return { result: fail("context-overflow", `The prompt is too long for ${config.model}'s context window (${detail})`) };
      if (config.kind === "ollama" && status === 404) {
        return { result: fail("other", `Ollama doesn't have the model "${config.model}". Run: ollama pull ${config.model}`) };
      }
      if (status < 300) return { result: fail("other", `${label} returned a response Clipper can't read`) };
      return { result: fail("other", `${label} returned HTTP ${status}${said}`) };
    }
    if (NoObjectGeneratedError.isInstance(error)) {
      log.debug(`${label} output that didn't match the schema`, scrub((error.text ?? "").slice(0, RAW_LOG_CHARS)));
      const cutOff = error.finishReason === "length";
      return { result: fail("invalid-output", cutOff ? `${config.model}'s answer was cut off at its output limit` : `${config.model} answered in the wrong format`) };
    }
    if (NoOutputGeneratedError.isInstance(error)) return { result: fail("invalid-output", `${config.model} returned no answer`) };
    const message = error instanceof Error ? error.message : String(error);
    return { result: fail("other", `${label} failed: ${message.slice(0, DETAIL_CHARS)}`) };
  }

  async function attempt<T>(request: GenerateRequest<T>): Promise<Outcome<T>> {
    const timeout = AbortSignal.timeout(timeoutMs);
    try {
      const result = await generateText({
        model,
        instructions: request.system,
        prompt: request.prompt,
        output: Output.object({ schema: request.schema as Parameters<typeof Output.object>[0]["schema"] }),
        temperature: request.temperature,
        maxOutputTokens: request.maxOutputTokens,
        maxRetries: 0, // R3: retries are ours, so an unreachable server fails at once
        abortSignal: AbortSignal.any([request.signal, timeout]),
        providerOptions: providerOptions(config, request),
      });
      const usage = { inputTokens: result.usage.inputTokens ?? 0, outputTokens: result.usage.outputTokens ?? 0 };
      return { result: { ok: true, value: result.output as T, usage } };
    } catch (error) {
      if (request.signal.aborted) throw request.signal.reason; // a cancel, not a failure
      if (timeout.aborted) return { result: fail("other", `${label} didn't answer within ${Math.round(timeoutMs / 1000)} s`) };
      return classify<T>(error);
    }
  }

  async function generate<T>(request: GenerateRequest<T>): Promise<GenerateResult<T>> {
    if (needsKey(config) && !deps.key) return fail("auth", `No API key set for ${label}`); // nothing is sent
    for (let tries = 0; ; tries += 1) {
      const outcome = await attempt(request);
      if ("result" in outcome) return outcome.result;
      if (tries === RETRIES) return outcome.retry;
      log.debug(`${outcome.retry.message}; retrying`);
      try {
        await sleep(retryDelayMs(outcome.retryAfter, tries), request.signal);
      } catch (error) {
        if (request.signal.aborted) throw request.signal.reason;
        throw error;
      }
    }
  }

  return { id: config.id, model: config.model, contextTokens: config.contextTokens, generate };
}

export { createStructuredAI, defaultTimeoutMs };
export type { LlmDeps };
