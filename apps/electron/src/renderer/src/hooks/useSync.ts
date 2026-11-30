import { useEffect } from "react";
import { api } from "../lib/api";
import { useImportStore } from "../store/importStore";
import { useJobsStore } from "../store/jobsStore";
import { useModelsStore } from "../store/modelsStore";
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
    void api.invoke("model:downloads").then(useModelsStore.getState().setAll);
    void api.invoke("import:current").then(useImportStore.getState().set);

    const offChanged = api.on("job:changed", (job) => {
      useJobsStore.getState().upsert(job);
      // a finished run brings clips and a thumbnail to the project list
      if (FINISHED.has(job.status)) void useProjectsStore.getState().refresh();
    });
    const offProgress = api.on("job:progress", (update) => useJobsStore.getState().progress(update));
    // SPEC-155 R17: a finished download shows up as an installed model
    const offModel = api.on("model:download-changed", (state) => {
      useModelsStore.getState().upsert(state);
      if (state.status === "done") void useSettingsStore.getState().refresh();
    });
    const offImport = api.on("import:changed", (state) => useImportStore.getState().set(state)); // SPEC-190
    return () => {
      offImport();
      offChanged();
      offProgress();
      offModel();
    };
  }, []);
}

export { useSync };
