import { join } from "node:path";
import type { AppSettings } from "@shared/schemas";
import type { Job } from "@shared/types";
import { describe, expect, it } from "vitest";
import { defaultSettings } from "../settings/resolve";
import { MESSAGES } from "./preflight";
import { buildStartMessage } from "./start";
import type { StartDeps } from "./start";

const bins = { ffmpeg: join("bin", "ffmpeg.exe"), ffprobe: join("bin", "ffprobe.exe"), whisperCli: join("bin", "whisper-cli.exe"), ytDlp: join("bin", "yt-dlp.exe") };
const JOB: Job = { id: "j1", projectId: "p1", kind: "full", status: "queued", stageProgress: 0, overall: 0, warnings: [], createdAt: "2026-11-28T00:00:00.000Z" };
const PROJECT = { id: "p1", name: "Talk", dir: "C:/projects/p1", language: "bn" as const, sourcePath: "C:/talk.mp4", createdAt: "2026-11-28T00:00:00.000Z" };

const SETTINGS: AppSettings = {
  ...defaultSettings(),
  llm: { providers: [{ id: "a1", kind: "anthropic", model: "claude-sonnet-5-5", contextTokens: 128000 }], activeId: "a1" },
  transcription: {
    providers: [{ id: "groq", kind: "openai-compatible-transcription", label: "Groq", baseUrl: "https://api.groq.com/openai/v1", model: "whisper-large-v3" }],
    byLanguage: { bn: { kind: "cloud", providerId: "groq" } },
  },
};

function deps(keys: Record<string, string>): StartDeps {
  return {
    settings: () => SETTINGS,
    keys: { get: async (id) => keys[id] },
    bins,
    fontsDir: "fonts",
    modelsDir: "models",
    presets: async () => [],
    exists: () => true,
  };
}

describe("buildStartMessage (SPEC-120 R6)", () => {
  it("gives the worker the language's transcription, the active LLM and both keys", async () => {
    const build = await buildStartMessage(JOB, PROJECT, deps({ a1: "llm-key-123", groq: "groq-key-456" }));
    expect(build).toMatchObject({
      ok: true,
      message: {
        type: "start",
        jobId: "j1",
        projectDir: "C:/projects/p1",
        llm: { config: { id: "a1" }, key: "llm-key-123" },
        transcription: { config: { id: "groq", kind: "openai-compatible-transcription" }, key: "groq-key-456" },
      },
    });
  });

  it("fails with every preflight problem instead of starting", async () => {
    const build = await buildStartMessage(JOB, PROJECT, deps({}));
    expect(build).toEqual({ ok: false, message: `${MESSAGES.noKey("Groq")} ${MESSAGES.noKey("Anthropic")}` });
  });

  it("starts with no LLM key when the project's own timestamps fill every clip (SPEC-200 R5)", async () => {
    const manualClips = [{ start: 0, end: 30 }, { start: 40, end: 70 }];
    const settings = { clipCount: 2, minSec: 20, maxSec: 60, presets: ["youtube-shorts" as const], manualClips };
    const build = await buildStartMessage(JOB, PROJECT, { ...deps({ groq: "groq-key-456" }), projectSettings: async () => settings });
    expect(build).toMatchObject({ ok: true, message: { llm: { config: { id: "a1" } } } });
    const tooFew = await buildStartMessage(JOB, PROJECT, { ...deps({ groq: "groq-key-456" }), projectSettings: async () => ({ ...settings, clipCount: 3 }) });
    expect(tooFew).toEqual({ ok: false, message: MESSAGES.noKey("Anthropic") });
  });
});
