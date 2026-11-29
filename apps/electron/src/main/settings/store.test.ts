import type { AppSettings } from "@shared/schemas";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase } from "../db";
import type { Database } from "../db";
import { silentLogger } from "../pipeline/log";
import { defaultSettings } from "./resolve";
import { createSettingsStore, MESSAGES } from "./store";
import { testProvider, MESSAGES as TEST_MESSAGES } from "./testProvider";
import { buildSettingsView, installedWhisperModels } from "./view";

let db: Database;
let removed: string[];

beforeEach(() => {
  db = openDatabase(":memory:");
  removed = [];
});

afterEach(() => {
  db.close();
});

function store() {
  return createSettingsStore({ db, keys: { remove: async (id) => void removed.push(id) }, log: silentLogger });
}

const OLLAMA = { id: "ollama", kind: "ollama" as const, baseUrl: "http://localhost:11434", model: "qwen3:8b", contextTokens: 8192 };
const ANTHROPIC = { id: "a1", kind: "anthropic" as const, model: "claude-sonnet-5-5", contextTokens: 128000 };
const GROQ = { id: "groq", kind: "openai-compatible-transcription" as const, label: "Groq", baseUrl: "https://api.groq.com/openai/v1", model: "whisper-large-v3" };

describe("settings store (SPEC-155 R1–R6)", () => {
  it("reads M3 rows without onboarding, saves it, and clears it with null (M5 R20)", async () => {
    const m3Row = { ...defaultSettings() };
    db.prepare("INSERT INTO settings (key, value) VALUES ('app', ?)").run(JSON.stringify(m3Row));
    const settings = store();
    expect(settings.get().onboarding).toBeUndefined();
    const onboarding = { completedAt: "2026-11-29T10:00:00.000Z", languages: ["bn" as const, "en" as const] };
    expect((await settings.update({ onboarding })).ok).toBe(true);
    expect(settings.get().onboarding).toEqual(onboarding);
    expect((await settings.update({ onboarding: null })).ok).toBe(true);
    expect(settings.get().onboarding).toBeUndefined();
    expect((await settings.update({ onboarding: { completedAt: "x", languages: [] } })).ok).toBe(false);
  });

  it("gives the defaults on an empty database and after a damaged row", () => {
    expect(store().get()).toEqual(defaultSettings());
    db.prepare("INSERT INTO settings (key, value) VALUES ('app', '{not json')").run();
    expect(store().get()).toEqual(defaultSettings());
  });

  it("saves a valid patch section by section and clears projectsRoot with null", async () => {
    const settings = store();
    const saved = await settings.update({ llm: { providers: [OLLAMA, ANTHROPIC], activeId: "a1" }, projectsRoot: "D:/Clips", lastLanguage: "bn" });
    expect(saved.ok).toBe(true);
    expect(settings.get()).toMatchObject({ llm: { activeId: "a1" }, projectsRoot: "D:/Clips", lastLanguage: "bn", defaults: defaultSettings().defaults });
    await settings.update({ projectsRoot: null });
    expect(settings.get().projectsRoot).toBeUndefined();
    expect(settings.get().llm.providers).toHaveLength(2);
  });

  it.each<[string, Parameters<ReturnType<typeof store>["update"]>[0], string]>([
    ["duplicate ids", { llm: { providers: [OLLAMA, { ...ANTHROPIC, id: "ollama" }] } }, MESSAGES.duplicate("AI providers", "ollama")],
    ["an unknown active provider", { llm: { providers: [OLLAMA], activeId: "a1" } }, MESSAGES.noActive],
    ["a deleted transcription provider", { transcription: { providers: [], byLanguage: { hi: { kind: "cloud", providerId: "groq" } } } }, MESSAGES.noTranscriber("Hindi")],
  ])("rejects %s and saves nothing", async (_, patch, message) => {
    const settings = store();
    expect(await settings.update(patch)).toEqual({ ok: false, message });
    expect(settings.get()).toEqual(defaultSettings());
  });

  it("rejects bad output defaults with the schema's message (R5)", async () => {
    const settings = store();
    const result = await settings.update({ defaults: { presets: ["tiktok"], clipCount: 10, minSec: 60, maxSec: 20 } });
    expect(result.ok).toBe(false);
    expect(result.ok ? "" : result.message).toContain("The shortest clip length must be less than the longest");
    expect((await settings.update({ defaults: { presets: [], clipCount: 10, minSec: 20, maxSec: 60 } })).ok).toBe(false);
  });

  it("removes the keys of deleted providers (R4)", async () => {
    const settings = store();
    await settings.update({ llm: { providers: [OLLAMA, ANTHROPIC] }, transcription: { providers: [GROQ], byLanguage: { bn: { kind: "cloud", providerId: "groq" } } } });
    await settings.update({ llm: { providers: [OLLAMA] }, transcription: { providers: [], byLanguage: {} } });
    expect(removed.sort()).toEqual(["a1", "groq"]);
  });
});

describe("settings view (SPEC-155, SPEC-110 R6)", () => {
  it("shows key status and privacy, never a key, and the choice for every language", async () => {
    const key = "sk-ant-secret-key-1234";
    const settings: AppSettings = { ...defaultSettings(), llm: { providers: [OLLAMA, ANTHROPIC], activeId: "a1" }, transcription: { providers: [GROQ], byLanguage: { bn: { kind: "cloud", providerId: "groq" } } } };
    const view = await buildSettingsView(settings, {
      keys: { status: async (id) => (id === "a1" ? { hasKey: true, last4: key.slice(-4) } : { hasKey: false }) },
      modelsDir: "C:/models",
      defaultProjectsRoot: "C:/Users/me/Documents/Clipper/Projects",
      presets: [{ id: "tiktok", label: "TikTok", width: 1080, height: 1920, maxFps: 30, minDurationSec: 3, maxDurationSec: 600, loudnessLUFS: -14, captionSafe: { top: 1, bottom: 1, side: 1 } }],
      captionStyles: { schemaVersion: 1, default: "bold-pop", styles: [{ id: "clean", label: "Clean", fontSize: 72, text: "FFFFFF", outline: "000000", outlineWidth: 6, box: null, highlight: null }, { id: "bold-pop", label: "Bold pop", fontSize: 76, text: "FFFFFF", outline: "000000", outlineWidth: 7, box: null, highlight: "FFD60A" }] },
      listDir: async () => ["ggml-base.bin", "ggml-large-v3-turbo.bin", "notes.txt"],
    });
    expect(JSON.stringify(view)).not.toContain(key);
    // SPEC-090 R9: the picker gets ids, labels and whether a style lights words
    expect(view.captionStyles).toEqual([{ id: "clean", label: "Clean", highlight: false }, { id: "bold-pop", label: "Bold pop", highlight: true }]);
    expect(view.defaultCaptionStyle).toBe("bold-pop");
    expect(view.llmProviders.map((provider) => [provider.id, provider.key, provider.privacy])).toEqual([
      ["ollama", { hasKey: false }, { local: true }],
      ["a1", { hasKey: true, last4: "1234" }, { local: false, recipient: "Anthropic" }],
    ]);
    expect(view.transcriptionByLanguage).toEqual({ bn: { kind: "cloud", providerId: "groq" }, en: { kind: "local", model: "small" }, hi: { kind: "local", model: "large-v3-turbo" } });
    expect(view.installedWhisperModels).toEqual(["base", "large-v3-turbo"]);
    expect(view.projectsRoot).toBe("C:/Users/me/Documents/Clipper/Projects");
    expect(view.presets).toEqual([{ id: "tiktok", label: "TikTok" }]);
  });

  it("lists no models when the folder is missing", async () => {
    expect(await installedWhisperModels("C:/nowhere", async () => Promise.reject(new Error("ENOENT")))).toEqual([]);
  });
});

describe("testProvider (SPEC-155 R7)", () => {
  const settings: AppSettings = { ...defaultSettings(), llm: { providers: [OLLAMA, ANTHROPIC] } };
  const signal = new AbortController().signal;

  it("needs a saved provider, and a key for cloud kinds", async () => {
    expect(await testProvider("nope", { settings, keys: { get: async () => undefined }, signal })).toEqual({ ok: false, message: TEST_MESSAGES.notFound });
    expect(await testProvider("a1", { settings, keys: { get: async () => undefined }, signal })).toEqual({ ok: false, message: TEST_MESSAGES.noKey("Anthropic") });
  });

  it("runs the checks with the saved key", async () => {
    const seen: (string | undefined)[] = [];
    const result = await testProvider("a1", {
      settings,
      keys: { get: async () => "the-key" },
      signal,
      createAI: (config, key) => {
        seen.push(key);
        return { id: config.id, model: config.model, contextTokens: config.contextTokens, generate: async () => ({ ok: false, kind: "unreachable", message: "Can't reach Anthropic." }) };
      },
    });
    expect(seen).toEqual(["the-key"]);
    expect(result).toMatchObject({ ok: true, report: { reachable: { status: "fail", message: "Can't reach Anthropic." } } });
  });
});
