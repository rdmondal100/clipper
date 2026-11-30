import { create } from "zustand";
import type { ImportState } from "@shared/types";

// SPEC-190: the one URL import, mirrored from main's import:changed pushes
type ImportStore = {
  current: ImportState | null;
  set: (state: ImportState | null) => void;
};

const useImportStore = create<ImportStore>((set) => ({
  current: null,
  set: (current) => set({ current }),
}));

export { useImportStore };
