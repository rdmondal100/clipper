import { create } from "zustand";
import type { SettingsPatch } from "@shared/schemas";
import type { Result, SettingsView } from "@shared/types";
import { api } from "../lib/api";

// SPEC-155: the settings view from main (never a key), refreshed after every change
type SettingsStore = {
  view: SettingsView | null;
  refresh: () => Promise<void>;
  update: (patch: SettingsPatch) => Promise<Result>;
};

const useSettingsStore = create<SettingsStore>((set) => ({
  view: null,
  refresh: async () => set({ view: await api.invoke("settings:get") }),
  update: async (patch) => {
    const result = await api.invoke("settings:update", patch);
    if (!result.ok) return result;
    set({ view: result.settings });
    return { ok: true };
  },
}));

export { useSettingsStore };
