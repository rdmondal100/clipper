import { useEffect } from "react";
import { api } from "../lib/api";
import { useJobsStore } from "../store/jobsStore";
import { useProjectsStore } from "../store/projectsStore";
import { useSettingsStore } from "../store/settingsStore";

const FINISHED = new Set(["done", "failed", "cancelled"]);

// SPEC-140 R1: call once in App — loads the mirrors and keeps them in step with main's pushes
function useSync() {
  useEffect(() => {
    const jobs = useJobsStore.getState();
    void api.invoke("job:list").then(jobs.setAll);
    void useProjectsStore.getState().refresh();
    void useSettingsStore.getState().refresh();

    const offChanged = api.on("job:changed", (job) => {
      useJobsStore.getState().upsert(job);
      // a finished run brings clips and a thumbnail to the project list
      if (FINISHED.has(job.status)) void useProjectsStore.getState().refresh();
    });
    const offProgress = api.on("job:progress", (update) => useJobsStore.getState().progress(update));
    return () => {
      offChanged();
      offProgress();
    };
  }, []);
}

export { useSync };
