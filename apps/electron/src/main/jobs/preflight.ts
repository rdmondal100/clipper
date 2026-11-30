import { dirname } from "node:path";
import { LANGUAGES } from "@shared/languages";
import type { LanguageCode } from "@shared/languages";
import { providerLabel } from "@shared/providers";
import type { AppSettings } from "@shared/schemas";
import type { Bins } from "../media";
import { whisperModelPath } from "../media/whisper";
import { activeLlm, llmNeedsKey, transcriptionChoice, transcriptionConfig } from "../settings/resolve";

type PreflightDeps = {
  settings: AppSettings;
  bins: Bins;
  modelsDir: string;
  exists: (path: string) => boolean;
  hasKey: (providerId: string) => Promise<boolean>;
  needsLlm?: boolean; // SPEC-200 R5: false when the user's timestamps already reach clipCount; default true
};

const MESSAGES = {
  noFfmpeg: (dir: string) => `ffmpeg.exe and ffprobe.exe are needed in ${dir}. Reinstall Clipper (developers: run "npm run check:bins").`,
  noWhisper: (dir: string) => `whisper-cli.exe is needed in ${dir} for transcription on this PC. Reinstall Clipper, or choose cloud transcription in Settings.`,
  noModel: (language: string, model: string, dir: string) =>
    `Transcribing ${language} on this PC needs the whisper model ggml-${model}.bin in ${dir}. Add it there, or choose another way to transcribe ${language} in Settings.`,
  noTranscriber: (language: string) => `Choose how to transcribe ${language} in Settings.`,
  noLlm: "Choose an AI provider for finding clips in Settings.",
  noKey: (label: string) => `Add the API key for ${label} in Settings.`,
};

// SPEC-120 R12: everything that would stop a job before it starts, each with what to do about it
async function preflight(language: LanguageCode, deps: PreflightDeps): Promise<string[]> {
  const { settings, bins } = deps;
  const problems: string[] = [];
  const binDir = dirname(bins.ffmpeg);
  const name = LANGUAGES[language].name;

  if (!deps.exists(bins.ffmpeg) || !deps.exists(bins.ffprobe)) problems.push(MESSAGES.noFfmpeg(binDir));

  const choice = transcriptionChoice(settings, language);
  const transcription = transcriptionConfig(settings, language);
  if (choice.kind === "local") {
    if (!deps.exists(bins.whisperCli)) problems.push(MESSAGES.noWhisper(binDir));
    if (!deps.exists(whisperModelPath(deps.modelsDir, choice.model))) problems.push(MESSAGES.noModel(name, choice.model, deps.modelsDir));
  } else if (!transcription) {
    problems.push(MESSAGES.noTranscriber(name));
  } else if (!(await deps.hasKey(transcription.id))) {
    problems.push(MESSAGES.noKey(transcription.kind === "openai-compatible-transcription" ? transcription.label : transcription.id));
  }

  // SPEC-200 R5: a project whose own timestamps fill every clip never calls the LLM
  if (deps.needsLlm === false) return problems;
  const llm = activeLlm(settings);
  if (!llm) problems.push(MESSAGES.noLlm);
  else if (llmNeedsKey(llm) && !(await deps.hasKey(llm.id))) problems.push(MESSAGES.noKey(providerLabel(llm)));

  return problems;
}

// SPEC-200 R5: the LLM is needed only when the user's timestamps don't already reach clipCount
function needsLlm(settings: { clipCount: number; manualClips?: unknown[] | undefined }) {
  return (settings.manualClips?.length ?? 0) < settings.clipCount;
}

export { MESSAGES, needsLlm, preflight };
export type { PreflightDeps };
