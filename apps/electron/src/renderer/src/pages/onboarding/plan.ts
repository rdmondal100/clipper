import { LANGUAGES, WHISPER_MODELS } from "@shared/languages";
import type { LanguageCode, WhisperModel } from "@shared/languages";
import type { HardwareProfile } from "@shared/types";
import { RECOMMENDED_OLLAMA_MODEL, WHISPER_MODEL_FILES } from "@shared/whisperModels";

const SLOW_MODEL_BYTES = 1e9; // R21.3: bigger models are slow on a PC without a strong GPU

// R21.3: one row per distinct recommended model, with the languages that use it, smallest first
function recommendedModels(languages: LanguageCode[]): { model: WhisperModel; languages: LanguageCode[] }[] {
  return WHISPER_MODELS.flatMap((model) => {
    const users = languages.filter((code) => LANGUAGES[code].recommendedWhisperModel === model);
    return users.length > 0 ? [{ model, languages: users }] : [];
  });
}

function slowOnThisPc(profile: HardwareProfile["profile"] | undefined, model: WhisperModel) {
  return profile === "lite" && WHISPER_MODEL_FILES[model].sizeBytes > SLOW_MODEL_BYTES;
}

// R21.4: the profile's model when Ollama has it, else the first one Ollama has
function preferredOllamaModel(profile: HardwareProfile["profile"] | undefined, installed: string[]) {
  const wanted = RECOMMENDED_OLLAMA_MODEL[profile ?? "lite"];
  return installed.find((name) => name === wanted) ?? installed[0];
}

export { preferredOllamaModel, recommendedModels, slowOnThisPc };
