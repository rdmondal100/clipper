import { create } from "zustand";
import type { Job, JobProgress } from "@shared/types";

// SPEC-140 R1: the latest job of every project, mirrored from main (job:list, job:changed, job:progress)
type JobsStore = {
  byProject: Record<string, Job>;
  loaded: boolean;
  setAll: (jobs: Job[]) => void;
  upsert: (job: Job) => void;
  progress: (update: JobProgress) => void;
};

const useJobsStore = create<JobsStore>((set) => ({
  byProject: {},
  loaded: false,
  setAll: (jobs) => set({ byProject: Object.fromEntries(jobs.map((job) => [job.projectId, job])), loaded: true }),
  upsert: (job) =>
    set((state) => {
      const current = state.byProject[job.projectId];
      // an older job's late update must not replace the newer one
      if (current && current.id !== job.id && current.createdAt > job.createdAt) return state;
      return { byProject: { ...state.byProject, [job.projectId]: job } };
    }),
  progress: (update) =>
    set((state) => {
      const current = state.byProject[update.projectId];
      if (!current || current.id !== update.jobId) return state;
      const { stage, clipId, stageProgress, overall, note } = update;
      const next: Job = { ...current, stage, stageProgress, overall };
      if (clipId) next.clipId = clipId;
      else delete next.clipId;
      if (note) next.note = note;
      else delete next.note;
      return { byProject: { ...state.byProject, [update.projectId]: next } };
    }),
}));

export { useJobsStore };
