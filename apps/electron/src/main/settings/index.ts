// SPEC-110 + SPEC-155: keyStore.ts encrypts API keys with safeStorage into keysFilePath(); store.ts
// keeps the app settings in the database; view.ts is what the renderer may see (key status, never a
// key); resolve.ts answers "which LLM / transcription does this language use"; testProvider.ts runs
// Test connection. No Electron imports here: main passes safeStorage, paths and the database in.

export { createKeyStore, keyStatus } from "./keyStore";
export type { KeyStatus, KeyStore, KeyStoreDeps, SafeStorageLike, SaveResult } from "./keyStore";
export { activeLlm, defaultSettings, transcriptionChoice, transcriptionConfig } from "./resolve";
export { rendererProviders } from "./serialize";
export type { RendererLlmProvider, RendererProviders, RendererTranscriptionProvider, StoredProviders } from "./serialize";
export { createSettingsStore } from "./store";
export type { SettingsStore } from "./store";
export { testProvider } from "./testProvider";
export { buildSettingsView, installedWhisperModels } from "./view";
