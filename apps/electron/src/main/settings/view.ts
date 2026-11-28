import { readdir } from "node:fs/promises";
import { WHISPER_MODELS } from "@shared/languages";
import type { WhisperModel } from "@shared/languages";
import { providerPrivacy } from "@shared/providers";
import type { AppSettings, CaptionStylesFile, Preset } from "@shared/schemas";
import type { KeyStatus, SettingsView } from "@shared/types";
import { allTranscriptionChoices } from "./resolve";

type ViewDeps = {
  keys: { status: (providerId: string) => Promise<KeyStatus> };
  modelsDir: string;
  defaultProjectsRoot: string;
  presets: Preset[];
  captionStyles: CaptionStylesFile; // SPEC-090 R9
  listDir?: (dir: string) => Promise<string[]>;
};

// R10: the whisper models already in the models folder (downloads come in M5)
async function installedWhisperModels(modelsDir: string, listDir: (dir: string) => Promise<string[]> = readdir): Promise<WhisperModel[]> {
  let files: string[];
  try {
    files = await listDir(modelsDir);
  } catch {
    return [];
  }
  return WHISPER_MODELS.filter((model) => files.includes(`ggml-${model}.bin`));
}

// SPEC-155 / SPEC-110 R6: what the settings page gets — key status, never a key
async function buildSettingsView(settings: AppSettings, deps: ViewDeps): Promise<SettingsView> {
  const llmProviders = await Promise.all(
    settings.llm.providers.map(async (provider) => ({ ...provider, key: await deps.keys.status(provider.id), privacy: providerPrivacy(provider) })),
  );
  const transcriptionProviders = await Promise.all(
    settings.transcription.providers.map(async (provider) => ({ ...provider, key: await deps.keys.status(provider.id) })),
  );
  return {
    settings,
    llmProviders,
    transcriptionProviders,
    transcriptionByLanguage: allTranscriptionChoices(settings),
    installedWhisperModels: await installedWhisperModels(deps.modelsDir, deps.listDir),
    modelsDir: deps.modelsDir,
    projectsRoot: settings.projectsRoot ?? deps.defaultProjectsRoot,
    presets: deps.presets.map((preset) => ({ id: preset.id, label: preset.label })),
    captionStyles: deps.captionStyles.styles.map((style) => ({ id: style.id, label: style.label, highlight: style.highlight !== null })),
    defaultCaptionStyle: deps.captionStyles.default,
  };
}

export { buildSettingsView, installedWhisperModels };
export type { ViewDeps };
