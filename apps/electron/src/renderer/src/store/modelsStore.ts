import { create } from "zustand";
import type { WhisperModel } from "@shared/languages";
import type { ModelDownloadState } from "@shared/whisperModels";

// SPEC-155 R17: the latest download state per model, mirrored from main's pushes
type ModelsStore = {
  downloads: Partial<Record<WhisperModel, ModelDownloadState>>;
  setAll: (states: ModelDownloadState[]) => void;
  upsert: (state: ModelDownloadState) => void;
};

const useModelsStore = create<ModelsStore>((set) => ({
  downloads: {},
  setAll: (states) => set({ downloads: Object.fromEntries(states.map((state) => [state.model, state])) }),
  upsert: (state) => set((store) => ({ downloads: { ...store.downloads, [state.model]: state } })),
}));

export { useModelsStore };
