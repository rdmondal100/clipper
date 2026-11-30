import { join } from "node:path";
import type { AppSettings } from "@shared/schemas";
import { describe, expect, it } from "vitest";
import { defaultSettings } from "../settings/resolve";
import { MESSAGES, needsLlm, preflight } from "./preflight";

const BIN = join("C:", "Clipper", "bin");
const MODELS = join("C:", "Clipper", "models");
const bins = { ffmpeg: join(BIN, "ffmpeg.exe"), ffprobe: join(BIN, "ffprobe.exe"), whisperCli: join(BIN, "whisper-cli.exe"), ytDlp: join(BIN, "yt-dlp.exe") };

const WITH_OLLAMA: AppSettings = {
  ...defaultSettings(),
  llm: { providers: [{ id: "ollama", kind: "ollama", baseUrl: "http://localhost:11434", model: "qwen3:8b", contextTokens: 8192 }], activeId: "ollama" },
};

function check(settings: AppSettings, language: "bn" | "en" | "hi", files: string[], keys: string[] = []) {
  return preflight(language, {
    settings,
    bins,
    modelsDir: MODELS,
    exists: (path) => files.includes(path),
    hasKey: async (id) => keys.includes(id),
  });
}

const ALL_BINS = [bins.ffmpeg, bins.ffprobe, bins.whisperCli];

describe("preflight (SPEC-120 R12)", () => {
  it("passes with the binaries, the language's model and a local LLM", async () => {
    expect(await check(WITH_OLLAMA, "en", [...ALL_BINS, join(MODELS, "ggml-small.bin")])).toEqual([]);
  });

  it.each([
    ["bn", "Bangla", "large-v3-turbo"],
    ["en", "English", "small"],
    ["hi", "Hindi", "large-v3-turbo"],
  ] as const)("asks for the %s model the registry recommends", async (language, name, model) => {
    expect(await check(WITH_OLLAMA, language, ALL_BINS)).toEqual([MESSAGES.noModel(name, model, MODELS)]);
  });

  it("reports missing ffmpeg and whisper-cli and a missing LLM", async () => {
    expect(await check(defaultSettings(), "en", [join(MODELS, "ggml-small.bin")])).toEqual([MESSAGES.noFfmpeg(BIN), MESSAGES.noWhisper(BIN), MESSAGES.noLlm]);
  });

  it("asks for no LLM when the user's timestamps fill every clip (SPEC-200 R5)", async () => {
    const files = [...ALL_BINS, join(MODELS, "ggml-small.bin")];
    const result = await preflight("en", { settings: defaultSettings(), bins, modelsDir: MODELS, exists: (path) => files.includes(path), hasKey: async () => false, needsLlm: false });
    expect(result).toEqual([]);
    expect(needsLlm({ clipCount: 3, manualClips: [{}, {}, {}] })).toBe(false);
    expect(needsLlm({ clipCount: 3, manualClips: [{}, {}] })).toBe(true);
    expect(needsLlm({ clipCount: 3 })).toBe(true);
  });

  it("needs a key for a cloud LLM, not for Ollama", async () => {
    const anthropic: AppSettings = { ...WITH_OLLAMA, llm: { providers: [{ id: "a1", kind: "anthropic", model: "claude-sonnet-5-5", contextTokens: 128000 }], activeId: "a1" } };
    const files = [...ALL_BINS, join(MODELS, "ggml-small.bin")];
    expect(await check(anthropic, "en", files)).toEqual([MESSAGES.noKey("Anthropic")]);
    expect(await check(anthropic, "en", files, ["a1"])).toEqual([]);
  });

  it("checks cloud transcription per language: provider and key, no whisper needed", async () => {
    const groq = { id: "groq", kind: "openai-compatible-transcription" as const, label: "Groq", baseUrl: "https://api.groq.com/openai/v1", model: "whisper-large-v3" };
    const cloud: AppSettings = { ...WITH_OLLAMA, transcription: { providers: [groq], byLanguage: { bn: { kind: "cloud", providerId: "groq" }, hi: { kind: "cloud", providerId: "gone" } } } };
    const ffmpegOnly = [bins.ffmpeg, bins.ffprobe];
    expect(await check(cloud, "bn", ffmpegOnly)).toEqual([MESSAGES.noKey("Groq")]);
    expect(await check(cloud, "bn", ffmpegOnly, ["groq"])).toEqual([]);
    expect(await check(cloud, "hi", ffmpegOnly, ["groq"])).toEqual([MESSAGES.noTranscriber("Hindi")]);
  });
});
