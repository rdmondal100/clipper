import type { AppSettings, CaptionStylesFile, Preset, Project } from "@shared/schemas";
import type { Job } from "@shared/types";
import type { Bins } from "../media";
import type { ProjectRow } from "../projects/repo";
import { activeLlm, transcriptionConfig } from "../settings/resolve";
import { needsLlm, preflight } from "./preflight";
import type { StartBuild } from "./queue";

type StartDeps = {
  settings: () => AppSettings;
  keys: { get: (providerId: string) => Promise<string | undefined> };
  bins: Bins;
  fontsDir: string;
  modelsDir: string;
  faceModel?: string; // SPEC-080
  presets: () => Promise<Preset[]>;
  captionStyles?: () => Promise<CaptionStylesFile>; // SPEC-090 R8
  exists: (path: string) => boolean;
  projectSettings?: (dir: string) => Promise<Project["settings"] | undefined>; // SPEC-200 R5; absent → the LLM is needed
};

// SPEC-120 R6: everything the worker needs for this job; preflight problems fail it before it starts
async function buildStartMessage(job: Job, project: ProjectRow, deps: StartDeps): Promise<StartBuild> {
  const settings = deps.settings();
  const projectSettings = await deps.projectSettings?.(project.dir);
  const problems = await preflight(project.language, {
    settings,
    bins: deps.bins,
    modelsDir: deps.modelsDir,
    exists: deps.exists,
    hasKey: async (id) => (await deps.keys.get(id)) !== undefined,
    needsLlm: projectSettings ? needsLlm(projectSettings) : true,
  });
  if (problems.length > 0) return { ok: false, message: problems.join(" ") };

  const transcription = transcriptionConfig(settings, project.language);
  if (!transcription) return { ok: false, message: "No transcription is set up for this language." }; // preflight already said so
  const llm = activeLlm(settings);
  const transcriptionKey = transcription.kind === "whisper-local" ? undefined : await deps.keys.get(transcription.id);
  const llmKey = llm ? await deps.keys.get(llm.id) : undefined;

  return {
    ok: true,
    message: {
      type: "start",
      jobId: job.id,
      ...(job.clipIds ? { clipIds: job.clipIds } : {}),
      projectDir: project.dir,
      bins: deps.bins,
      fontsDir: deps.fontsDir,
      modelsDir: deps.modelsDir,
      ...(deps.faceModel ? { faceModel: deps.faceModel } : {}),
      presets: await deps.presets(),
      ...(deps.captionStyles ? { captionStyles: await deps.captionStyles() } : {}),
      ...(llm ? { llm: { config: llm, ...(llmKey ? { key: llmKey } : {}) } } : {}),
      transcription: { config: transcription, ...(transcriptionKey ? { key: transcriptionKey } : {}) },
    },
  };
}

export { buildStartMessage };
export type { StartDeps };
