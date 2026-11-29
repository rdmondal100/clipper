import { LANGUAGE_CODES, LANGUAGES } from "@shared/languages";
import { AppSettingsSchema } from "@shared/schemas";
import type { AppSettings, SettingsPatch } from "@shared/schemas";
import type { Result } from "@shared/types";
import { z } from "zod";
import type { Database } from "../db";
import type { Logger } from "../pipeline/log";
import { defaultSettings } from "./resolve";

type SettingsStoreDeps = {
  db: Database;
  keys: { remove: (providerId: string) => Promise<void> };
  log: Logger;
};

const ROW_KEY = "app";

const MESSAGES = {
  duplicate: (what: string, id: string) => `Two ${what} have the same id "${id}".`,
  noActive: "The chosen AI provider for finding clips doesn't exist any more. Choose another one.",
  noTranscriber: (language: string) => `${language} is set to a transcription provider that doesn't exist any more. Choose another one.`,
  invalidRow: "The saved settings couldn't be read, so the defaults are used.",
};

function duplicateId(ids: string[]) {
  return ids.find((id, index) => ids.indexOf(id) !== index);
}

// R3: references between sections must point at something that exists
function crossCheck(settings: AppSettings): string | undefined {
  const llmDuplicate = duplicateId(settings.llm.providers.map((provider) => provider.id));
  if (llmDuplicate) return MESSAGES.duplicate("AI providers", llmDuplicate);
  const transcriptionDuplicate = duplicateId(settings.transcription.providers.map((provider) => provider.id));
  if (transcriptionDuplicate) return MESSAGES.duplicate("transcription providers", transcriptionDuplicate);
  if (settings.llm.activeId && !settings.llm.providers.some((provider) => provider.id === settings.llm.activeId)) return MESSAGES.noActive;
  for (const code of LANGUAGE_CODES) {
    const choice = settings.transcription.byLanguage[code];
    if (choice?.kind === "cloud" && !settings.transcription.providers.some((provider) => provider.id === choice.providerId)) {
      return MESSAGES.noTranscriber(LANGUAGES[code].name);
    }
  }
  return undefined;
}

function providerIds(settings: AppSettings) {
  return [...settings.llm.providers.map((provider) => provider.id), ...settings.transcription.providers.map((provider) => provider.id)];
}

// SPEC-155 R1–R6: one JSON row, read with defaults, written only when valid
function createSettingsStore(deps: SettingsStoreDeps) {
  const { db, log } = deps;

  function get(): AppSettings {
    const row = db.prepare("SELECT value FROM settings WHERE key = ?").get(ROW_KEY) as { value: string } | undefined;
    if (!row) return defaultSettings();
    try {
      const parsed = AppSettingsSchema.safeParse(JSON.parse(row.value));
      if (parsed.success) return parsed.data;
    } catch {
      // fall through to the defaults
    }
    log.warn(MESSAGES.invalidRow);
    return defaultSettings();
  }

  async function update(patch: SettingsPatch): Promise<Result<{ settings: AppSettings }>> {
    const before = get();
    const { projectsRoot, onboarding, ...sections } = patch;
    const merged: Record<string, unknown> = { ...before, ...sections };
    // null clears an optional field: projectsRoot back to the default, onboarding to run setup again
    for (const [field, value] of [["projectsRoot", projectsRoot], ["onboarding", onboarding]] as const) {
      if (value === null) delete merged[field];
      else if (value !== undefined) merged[field] = value;
    }

    const parsed = AppSettingsSchema.safeParse(merged);
    if (!parsed.success) return { ok: false, message: z.prettifyError(parsed.error) };
    const problem = crossCheck(parsed.data);
    if (problem) return { ok: false, message: problem };

    db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(ROW_KEY, JSON.stringify(parsed.data));
    // R4: a deleted provider's key goes with it
    const kept = new Set(providerIds(parsed.data));
    for (const id of providerIds(before)) if (!kept.has(id)) await deps.keys.remove(id);
    return { ok: true, settings: parsed.data };
  }

  return { get, update };
}

type SettingsStore = ReturnType<typeof createSettingsStore>;

export { createSettingsStore, MESSAGES };
export type { SettingsStore, SettingsStoreDeps };
