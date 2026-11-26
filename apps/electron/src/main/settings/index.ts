// SPEC-110: keyStore.ts encrypts API keys with safeStorage into keysFilePath(); serialize.ts is what
// the renderer may see ({ hasKey, last4 }, never a key). SPEC-155 adds the rest of the settings and
// wires both to IPC (SPEC-130).

export { createKeyStore, keyStatus } from "./keyStore";
export type { KeyStatus, KeyStore, KeyStoreDeps, SafeStorageLike, SaveResult } from "./keyStore";
export { rendererProviders } from "./serialize";
export type { RendererLlmProvider, RendererProviders, RendererTranscriptionProvider, StoredProviders } from "./serialize";
