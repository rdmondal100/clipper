# SPEC-110: AI providers and API keys

| | |
|---|---|
| **Status** | Done, except R2's live 6,000-token Bangla run (no Ollama on the build PC, see Implementation notes). The settings UI is SPEC-155 |
| **Milestone** | M1 (CLI use), M3 (settings UI via SPEC-155) |
| **Depends on** | SPEC-001 |
| **Code** | `src/main/ai/` (no Electron — used by the worker and the CLI), `src/main/settings/keyStore.ts` (Electron, `safeStorage`) |

## Goal

Let the user pick any LLM — local Ollama, any OpenAI-compatible server (LM Studio, Groq,
OpenRouter, vLLM), Anthropic, OpenAI or Google — and any transcription provider, behind two small
interfaces the pipeline uses. Keys stay encrypted and never reach the renderer.

## Interfaces used by the pipeline

```ts
type StructuredAI = {
  id: string; model: string; contextTokens: number;
  generate<T>(req: { system: string; prompt: string; schema: z.ZodType<T>;
                     temperature?: number; maxOutputTokens?: number; signal: AbortSignal })
    : Promise<{ ok: true; value: T; usage: { inputTokens: number; outputTokens: number } }
            | { ok: false; kind: "unreachable" | "auth" | "rate-limit" | "context-overflow" | "invalid-output" | "other"; message: string }>;
};

type Transcriber = /* see SPEC-040 */;
```

## Provider configs (stored in settings, keys stored separately)

```ts
type LlmProviderConfig =
  | { id: string; kind: "ollama"; baseUrl: string; model: string; contextTokens: number }      // default http://localhost:11434, 8192
  | { id: string; kind: "openai-compatible"; label: string; baseUrl: string; model: string; contextTokens: number }
  | { id: string; kind: "anthropic" | "openai" | "google"; model: string; contextTokens: number };

type TranscriptionProviderConfig =
  | { id: string; kind: "whisper-local"; model: "base" | "small" | "medium" | "large-v3-turbo" | "large-v3" }
  | { id: string; kind: "openai-compatible-transcription"; label: string; baseUrl: string; model: string };
```

## Rules

- R1. Implement `StructuredAI` with the Vercel AI SDK: `generateText({ model, output:
  Output.object({ schema }) })`, reading `result.output`. Don't use the deprecated `generateObject`.
- R2. Ollama must get an explicit context size matching `contextTokens` (its default is small and
  silently truncates long prompts). Decide in M1 between a native Ollama provider package (can set
  `num_ctx` per request) and the OpenAI-compatible endpoint (context set on the Ollama side); test
  both with a 6,000-token Bangla prompt and record the choice in implementation notes.
- R3. Map provider errors to `kind`: connection refused → `unreachable` ("Ollama isn't running.
  Start it, or pick another provider."), 401/403 → `auth`, 429 → `rate-limit` (retry 3× with
  backoff inside `generate`), context errors → `context-overflow`, schema failure →
  `invalid-output` (include the raw text, truncated, in the debug log only).
  - Retries: 429 and 5xx (Anthropic's 529 "overloaded" included), 3 times, waiting 1, 2, 4 s or the
    server's `Retry-After` up to 60 s. An unreachable server is not retried (it fails fast).
    A 5xx that is still failing after the retries is `other`.
  - Everything else is a result, never a throw: a missing key is `auth` without sending anything,
    a timeout is `other`, an unreadable response body is `other`. The one exception is cancel:
    when the caller's `signal` is aborted, `generate` throws the abort reason, so the runner's
    cancel path works as it does for every other stage.
- R4. Timeouts: 180 s per call for local providers, 90 s for cloud. Configurable. "Local" means
  Ollama (wherever it runs, since a self-hosted model is slow) or an OpenAI-compatible server on
  this computer (`localhost`, `127.x`, `::1`).
- R5. **Keys:** encrypted with Electron `safeStorage` in `<userData>/keys.bin` (same approach as
  WorkPulse's token store). If `safeStorage` isn't available, refuse to save and say why.
- R6. The renderer only ever sees `{ hasKey: boolean; last4?: string }`. Keys are given to the job
  worker in memory when a job starts and are never written to project folders or logs. Error
  messages are scrubbed of anything that looks like the key.
- R7. **Test connection** runs three checks and reports each: (1) reachable, (2) returns valid
  structured output for a tiny schema, (3) language check for bn, en and hi — a 5-sentence numbered
  passage in that language and the question "which sentence mentions X?"; pass if it returns the
  right ID. Also report average latency and output tokens per second.
  - Checks 1 and 2 share one tiny call: it is "reachable" unless that call comes back
    `unreachable` or `auth`. When check 1 fails, checks 2 and 3 are reported as skipped.
  - The passages are the registry's `connectionCheck` (SPEC-001): five sentences with the same
    meaning and order in every language, numbered `[0]`–`[4]` like segments (SPEC-050); only `[2]`
    mentions a river. The question is in English (SPEC-001 R15), so the model has to understand the
    passage, not match a word.
- R8. **Privacy label:** local providers → "Nothing leaves this computer". Cloud providers →
  "The transcript text is sent to {provider}. Your video is not uploaded." Local here is stricter
  than in R4: only a server on this computer counts. Ollama on another machine gets the cloud
  label, naming its host.
- R9. CLI reads keys from environment variables (`CLIPPER_ANTHROPIC_KEY`, `CLIPPER_OPENAI_KEY`,
  `CLIPPER_GOOGLE_KEY`, `CLIPPER_OPENAI_COMPAT_KEY`, `CLIPPER_TRANSCRIBE_KEY`) or a git-ignored
  `apps/electron/.env.local`. `CLIPPER_OPENAI_COMPAT_KEY` is optional (LM Studio and most local
  servers need none); the cloud kinds' keys are checked before a project folder is created, when
  the run reaches a stage that uses the LLM (SPEC-160 R4).

## Language notes

The language check (R7) is what tells a user "this model understands English but struggles with
Bangla". The UI shows the result per language next to the model.

## Acceptance criteria

- [x] A fake HTTP server test for each provider kind: success, 401, 429-then-success, malformed JSON.
      *(Each provider's own wire format: Ollama `/api/chat`, OpenAI-compatible `/chat/completions`,
      Anthropic `/v1/messages`, OpenAI `/v1/responses`, Google `:generateContent`. Also a schema
      mismatch and a non-JSON body for each.)*
- [x] `generate` returns `invalid-output` (not a throw) when the output fails the schema.
- [x] Ollama requests carry the configured context size (asserted on the request).
- [x] Keys: renderer-facing settings never include key material (unit test on the settings
      serializer); a log line containing a key is scrubbed.
- [x] Test connection returns per-language results (fake model answering bn wrong, en/hi right →
      bn fail, others pass).

## Test plan

`src/main/ai/*.test.ts` with a local fake HTTP server (node `http`), no real network.

## Open questions

- ~~Which packages exactly~~: answered in the implementation notes.
- Does Ollama silently cut a prompt longer than `num_ctx`, or refuse it? If it cuts, `generate`
  should report `context-overflow` when `usage.inputTokens` reaches `contextTokens`. Check in the
  R2 live run.

## Implementation notes

**Packages** (devDependencies, bundled by Vite per SPEC-002 R1): `ai` 7, `@ai-sdk/openai`,
`@ai-sdk/anthropic`, `@ai-sdk/google` (all 4.x), `@ai-sdk/openai-compatible` 3.x, and
`ollama-ai-provider-v2` 4.x for Ollama. Why that Ollama provider: it uses the native API (so
`num_ctx` can be set per request), its only dependencies are the AI SDK's own provider packages,
and it takes the standard `fetch` option. The other candidate, `ai-sdk-ollama`, wraps the `ollama`
client and silently repairs broken JSON, which would hide the `invalid-output` R3 asks for.

**R2 decision: Ollama's native `/api/chat`**, `options.num_ctx = contextTokens` on every request.
Ollama's OpenAI-compatible endpoint can't set the context size per request (only on the server,
with `OLLAMA_CONTEXT_LENGTH` or a Modelfile), so it can't meet R2. **Gotcha:**
`ollama-ai-provider-v2` sends `temperature` and `max_output_tokens` at the top level of the body,
which the native API ignores, so `generate` also puts `temperature` and `num_predict` into
`options`. **Not done:** the live comparison with a 6,000-token Bangla prompt. Ollama isn't
installed on the build PC. Run it before SPEC-180 and record the result here, together with the
open question above.

API (no Electron):

- `createStructuredAI(config, { key?, fetch?, timeoutMs?, sleep?, log? })` in `ai/llm.ts`.
  `generateText({ model, instructions, prompt, output: Output.object({ schema }), maxRetries: 0,
  abortSignal })`, reading `result.output` and `result.usage`.
- `testConnection(ai, { signal, now? })` in `ai/testConnection.ts` → `{ reachable,
  structuredOutput, languages: { bn, en, hi }, averageLatencyMs?, outputTokensPerSecond? }`, each
  check `pass | fail (message) | skipped`. Calls run one at a time; latency and speed cover the
  calls that answered.
- `createKeyStore({ safeStorage, file, log? })` and `keyStatus(key)` in `settings/keyStore.ts`;
  `rendererProviders(stored, keyStore)` in `settings/serialize.ts`. Both take what they need
  injected, so they are tested without Electron. They aren't wired to main or IPC yet: no channel
  for them is in a Ready spec (SPEC-130 and SPEC-155 do that).
- `scrubSecrets(text, secrets)` and `createScrubbingLogger(log, () => secrets)` in `ai/scrub.ts`;
  `retryDelayMs`, `isRetryableStatus`, `RETRIES` in `ai/retry.ts`. The transcription client now
  uses both, instead of its own copies.
- `providerPrivacy(config)`, `providerLabel(config)`, `isLoopbackUrl(url)` in
  `src/shared/providers.ts` (shared: main uses them for timeouts and messages, the settings UI for
  the R8 label). The label texts are `strings.privacyLocal` and `strings.privacyCloud(recipient)`.
- Schemas moved to `src/shared/schemas.ts`: `LlmProviderConfigSchema`,
  `TranscriptionProviderConfigSchema` (`ai/types.ts` re-exports their types) and `KeyFileSchema`.

**AI SDK 7, things that differ from older docs:** `system` is deprecated (use `instructions`);
`result.usage` is the total over all steps (`totalUsage` is deprecated); the Google factory is
`createGoogle` (`createGoogleGenerativeAI` is an alias); a refused connection is an `APICallError`
with no `statusCode`. Retries are ours (`maxRetries: 0`), because the SDK also retries refused
connections and R3 wants those to fail fast.

**Structured output per provider:** Ollama `format: <JSON schema>`; OpenAI-compatible
`response_format: json_schema` (`supportsStructuredOutputs: true`: LM Studio, vLLM, llama.cpp,
Groq and OpenRouter accept it); OpenAI's Responses API; Anthropic either native
`output_config.format` or a forced "json" tool, which the SDK picks per model; Google
`responseSchema`.

**Errors (R3), as implemented:**

| What happens | `kind` | Message |
|---|---|---|
| No key for anthropic / openai / google | `auth` | "No API key set for {label}" (nothing sent) |
| Connection refused / DNS / reset | `unreachable` | Ollama: "Ollama isn't running at {url}. Start it, or pick another provider." Others: "Can't reach {label}. …" |
| 401, 403, or a 400 whose text says the key is invalid (Google does that) | `auth` | "{label} rejected the API key (HTTP n)" |
| 429, 3 retries | `rate-limit` | "{label} kept rate-limiting requests (HTTP 429)" |
| 5xx (incl. 529), 3 retries | `other` | "{label} returned HTTP n: {detail}" |
| 4xx whose text is about context length | `context-overflow` | "The prompt is too long for {model}'s context window ({detail})" |
| Ollama 404 | `other` | "Ollama doesn't have the model "m". Run: ollama pull m" |
| 2xx body that isn't the provider's format | `other` | "{label} returned a response Clipper can't read" |
| Output not JSON / not matching the schema | `invalid-output` | raw text (500 chars) at debug only |
| Our per-call timer fires | `other` | "{label} didn't answer within n s" |
| Caller's signal aborted | throws the abort reason | |

Every message is scrubbed of the key; `{detail}` is the service's own message, cut to 200
characters. The timeout is our own `AbortSignal.timeout`, not the SDK's `timeout` option, so a
timeout can be told apart from a cancel.

**Key store:** one file, `safeStorage.encryptString(JSON of { schemaVersion: 1, keys: { [providerId]: key } })`,
written to `keys.bin.tmp` then renamed (`replaceFile`), one write at a time. Keys are trimmed (a
pasted key often ends in a newline). A file that won't decrypt or fails `KeyFileSchema` reads as
"no keys" with a warning to enter them again; the next save replaces it. Removing the last key
deletes the file. `last4` is shown only for keys of 12+ characters.

**Test connection:** checks 1 and 2 share the tiny call (R7). The passages are the registry's
`connectionCheck` (added to SPEC-001); the answer is `RIVER_ID` = 2. The registry test checks the
sentences are NFC, in their own script, and end with a sentence ender.

**Verified live on this PC (outside the tests):** with no Ollama, `generate` returned
`unreachable` with the R3 message at once, and `testConnection` reported reachable fail plus
skipped checks. The real Anthropic API with a made-up key gave `auth`, "Anthropic rejected the API
key (HTTP 401)", with the key nowhere in the result.

Tests: `ai/llm.test.ts` (fake server, 5 providers × 6 cases, plus requests, retries, Retry-After,
context errors, Ollama 404, scrubbing, debug-only raw output, timeout, cancel),
`ai/testConnection.test.ts`, `ai/scrub.test.ts`, `settings/keyStore.test.ts`,
`settings/serialize.test.ts`, `shared/providers.test.ts`, CLI `args.test.ts` / `run.test.ts`
(SPEC-160).

**Transcription half** (built with SPEC-040):

- `createTranscriber(config, { whisperCli, modelsDir, key?, fetch?, threads? })` in
  `src/main/ai/transcription.ts` turns a `TranscriptionProviderConfig` into a `Transcriber`:
  whisper.cpp for `whisper-local` (model file `<modelsDir>/ggml-<model>.bin`), or the
  OpenAI-compatible `/audio/transcriptions` client. The whisper model list is `WHISPER_MODELS` in
  `src/shared/languages.ts`.
- R6 for transcription: the key goes only into the `Authorization` header; any text the service
  sends back is scrubbed of it before it reaches a message or log. A missing key makes the
  transcriber fail with "No API key set for {label}" without sending a request.
- R9: the CLI reads `CLIPPER_TRANSCRIBE_KEY` and checks it before creating a project (SPEC-160).
- No dependency added: transcription uses Node's own `fetch`/`FormData`, not the AI SDK.
