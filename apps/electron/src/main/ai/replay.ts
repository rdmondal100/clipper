import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { LlmReplayEntrySchema, LlmReplayProviderSchema } from "@shared/schemas";
import { z } from "zod";
import type { StructuredAI } from "./types";

type GenerateRequest = Parameters<StructuredAI["generate"]>[0];

const MESSAGES = {
  noProvider: (dir: string) => `${dir} has no recorded LLM responses yet. Run once with --llm to record them.`,
  miss: "A request has no recorded response. Run again with --llm to record it (the prompt, transcript or settings changed).",
  changedProvider: (recorded: string, given: string) =>
    `These responses were recorded with ${recorded}, not ${given}. Use another --replay-llm folder.`,
};

// files outside our code are parsed with a schema; an unreadable file counts as missing
async function readJson<T>(path: string, schema: z.ZodType<T>): Promise<T | undefined> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch {
    return undefined;
  }
  try {
    const parsed = schema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

async function writeJson(path: string, data: unknown) {
  await writeFile(`${path}.tmp`, `${JSON.stringify(data, null, 2)}\n`, "utf8");
  await rename(`${path}.tmp`, path);
}

// everything that shapes the answer; the signal doesn't
function requestHash(request: GenerateRequest) {
  const { system, prompt, temperature, maxOutputTokens, schema } = request;
  const key = JSON.stringify({ system, prompt, temperature: temperature ?? null, maxOutputTokens: maxOutputTokens ?? null, schema: z.toJSONSchema(schema) });
  return createHash("sha256").update(key).digest("hex");
}

// SPEC-160 R7: replay a folder of recorded answers; with an inner provider, record what's missing
async function createReplayAI(dir: string, inner?: StructuredAI): Promise<StructuredAI> {
  const providerPath = join(dir, "provider.json");
  let provider = await readJson(providerPath, LlmReplayProviderSchema);
  if (!provider) {
    if (!inner) throw new Error(MESSAGES.noProvider(dir));
    provider = { schemaVersion: 1, id: inner.id, model: inner.model, contextTokens: inner.contextTokens };
    await mkdir(dir, { recursive: true });
    await writeJson(providerPath, provider);
  } else if (inner && (inner.id !== provider.id || inner.model !== provider.model || inner.contextTokens !== provider.contextTokens)) {
    throw new Error(MESSAGES.changedProvider(`${provider.id} ${provider.model}`, `${inner.id} ${inner.model}`));
  }

  const generate: StructuredAI["generate"] = async (request) => {
    const path = join(dir, `${requestHash(request)}.json`);
    const entry = await readJson(path, LlmReplayEntrySchema);
    if (entry) {
      const { response } = entry;
      if (!response.ok) return response;
      const value = request.schema.safeParse(response.value);
      if (!value.success) return { ok: false, kind: "invalid-output", message: "The recorded answer doesn't match the requested format" };
      return { ok: true, value: value.data, usage: response.usage };
    }
    if (!inner) return { ok: false, kind: "other", message: MESSAGES.miss };
    const result = await inner.generate(request);
    // a cancelled or unreachable call isn't an answer worth replaying
    if (result.ok || result.kind === "invalid-output" || result.kind === "context-overflow") {
      await writeJson(path, LlmReplayEntrySchema.parse({ schemaVersion: 1, response: result }));
    }
    return result;
  };

  return { id: provider.id, model: provider.model, contextTokens: provider.contextTokens, generate };
}

export { createReplayAI, MESSAGES as REPLAY_MESSAGES, requestHash };
