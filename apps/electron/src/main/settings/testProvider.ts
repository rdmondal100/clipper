import { providerLabel } from "@shared/providers";
import type { AppSettings, LlmProviderConfig } from "@shared/schemas";
import type { ConnectionReport, Result } from "@shared/types";
import { createStructuredAI, testConnection } from "../ai";
import type { StructuredAI } from "../ai";
import { llmNeedsKey } from "./resolve";

type TestProviderDeps = {
  settings: AppSettings;
  keys: { get: (providerId: string) => Promise<string | undefined> };
  signal: AbortSignal;
  createAI?: (config: LlmProviderConfig, key: string | undefined) => StructuredAI; // tests pass a fake
};

const MESSAGES = {
  notFound: "Save this provider first, then test it.",
  noKey: (label: string) => `Add the API key for ${label} first.`,
};

// SPEC-155 R7: SPEC-110 R7's checks on a saved provider with its saved key
async function testProvider(providerId: string, deps: TestProviderDeps): Promise<Result<{ report: ConnectionReport }>> {
  const config = deps.settings.llm.providers.find((provider) => provider.id === providerId);
  if (!config) return { ok: false, message: MESSAGES.notFound };
  const key = await deps.keys.get(providerId);
  if (llmNeedsKey(config) && !key) return { ok: false, message: MESSAGES.noKey(providerLabel(config)) };
  const ai = deps.createAI ? deps.createAI(config, key) : createStructuredAI(config, { key });
  return { ok: true, report: await testConnection(ai, { signal: deps.signal }) };
}

export { MESSAGES, testProvider };
