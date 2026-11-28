import { LANGUAGE_CODES, LANGUAGES } from "@shared/languages";
import type { LanguageCode } from "@shared/languages";
import type { AppSettings, LlmProviderConfig, TranscriptionChoice, TranscriptionProviderConfig } from "@shared/schemas";

// SPEC-155: what an empty database means
function defaultSettings(): AppSettings {
  return {
    schemaVersion: 1,
    llm: { providers: [] },
    transcription: { providers: [], byLanguage: {} },
    defaults: { presets: ["youtube-shorts"], clipCount: 10, minSec: 20, maxSec: 60 },
  };
}

// a language without a stored choice is transcribed locally with the registry's model (provisional until SPEC-180)
function transcriptionChoice(settings: AppSettings, language: LanguageCode): TranscriptionChoice {
  return settings.transcription.byLanguage[language] ?? { kind: "local", model: LANGUAGES[language].recommendedWhisperModel };
}

function allTranscriptionChoices(settings: AppSettings) {
  return Object.fromEntries(LANGUAGE_CODES.map((code) => [code, transcriptionChoice(settings, code)])) as Record<LanguageCode, TranscriptionChoice>;
}

// the config the transcriber is built from; undefined when the chosen cloud provider was deleted
function transcriptionConfig(settings: AppSettings, language: LanguageCode): TranscriptionProviderConfig | undefined {
  const choice = transcriptionChoice(settings, language);
  if (choice.kind === "local") return { id: "whisper-local", kind: "whisper-local", model: choice.model };
  return settings.transcription.providers.find((provider) => provider.id === choice.providerId);
}

function activeLlm(settings: AppSettings): LlmProviderConfig | undefined {
  return settings.llm.providers.find((provider) => provider.id === settings.llm.activeId);
}

// cloud kinds can't work without a key; Ollama and local servers usually need none (SPEC-110 R9)
function llmNeedsKey(config: LlmProviderConfig) {
  return config.kind === "anthropic" || config.kind === "openai" || config.kind === "google";
}

export { activeLlm, allTranscriptionChoices, defaultSettings, llmNeedsKey, transcriptionChoice, transcriptionConfig };
