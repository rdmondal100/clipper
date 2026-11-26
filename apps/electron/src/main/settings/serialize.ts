import { providerPrivacy } from "@shared/providers";
import type { Privacy } from "@shared/providers";
import { LlmProviderConfigSchema, TranscriptionProviderConfigSchema } from "@shared/schemas";
import type { LlmProviderConfig, TranscriptionProviderConfig } from "@shared/schemas";
import type { KeyStatus } from "./keyStore";

type RendererLlmProvider = LlmProviderConfig & { key: KeyStatus; privacy: Privacy };
type RendererTranscriptionProvider = TranscriptionProviderConfig & { key: KeyStatus };
type RendererProviders = { llm: RendererLlmProvider[]; transcription: RendererTranscriptionProvider[] };

type StoredProviders = { llm: unknown[]; transcription: unknown[] };

// keeps only entries that match their schema; parsing also drops unknown fields, so nothing
// key-like stored next to a config can ride along
function valid<T>(entries: unknown[], schema: { safeParse: (value: unknown) => { success: true; data: T } | { success: false } }) {
  return entries.flatMap((entry) => {
    const parsed = schema.safeParse(entry);
    return parsed.success ? [parsed.data] : [];
  });
}

// SPEC-110 R6: the provider settings as the renderer may see them: { hasKey, last4 } instead of keys
async function rendererProviders(stored: StoredProviders, keys: { status: (providerId: string) => Promise<KeyStatus> }): Promise<RendererProviders> {
  const llm = await Promise.all(
    valid(stored.llm, LlmProviderConfigSchema).map(async (config) => ({ ...config, key: await keys.status(config.id), privacy: providerPrivacy(config) })),
  );
  const transcription = await Promise.all(
    valid(stored.transcription, TranscriptionProviderConfigSchema).map(async (config) => ({ ...config, key: await keys.status(config.id) })),
  );
  return { llm, transcription };
}

export { rendererProviders };
export type { RendererLlmProvider, RendererProviders, RendererTranscriptionProvider, StoredProviders };
