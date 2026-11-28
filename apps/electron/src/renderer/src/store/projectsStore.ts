import { create } from "zustand";
import type { ProjectSummary } from "@shared/types";
import { api } from "../lib/api";

// SPEC-140 R1: the project list, mirrored from main; refreshed after our own changes and finished jobs
type ProjectsStore = {
  projects: ProjectSummary[];
  loaded: boolean;
  refresh: () => Promise<void>;
};

const useProjectsStore = create<ProjectsStore>((set) => ({
  projects: [],
  loaded: false,
  refresh: async () => {
    const projects = await api.invoke("project:list");
    set({ projects, loaded: true });
  },
}));

export { useProjectsStore };
