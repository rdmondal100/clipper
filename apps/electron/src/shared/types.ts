// shared by main, preload and renderer: every IPC channel and the data it carries (SPEC-130)
import type { LanguageCode } from "./languages";
import type { Clip, PresetId, Project, StageName } from "./schemas";

type AppInfo = {
  version: string;
  isDev: boolean;
};

// IPC can't carry thrown errors cleanly, so actions that can fail return a result
type Result<T extends object = object> = ({ ok: true } & T) | { ok: false; message: string };

// SPEC-120: a pipeline run for one project, as stored in the jobs table
type JobStatus = "queued" | "running" | "done" | "failed" | "cancelled";

type Job = {
  id: string;
  projectId: string;
  kind: "full";
  status: JobStatus;
  stage?: StageName;
  clipId?: string;
  stageProgress: number; // 0..1 within the current stage
  overall: number; // 0..1 over the whole run (SPEC-020 R7)
  note?: string;
  warnings: string[];
  error?: { stage?: StageName; message: string; sourceMissing: boolean };
  createdAt: string;
  startedAt?: string;
  finishedAt?: string;
};

// SPEC-120 R8: pushed for every runner update (already ≤ 4/s)
type JobProgress = {
  jobId: string;
  projectId: string;
  stage: StageName;
  clipId?: string;
  stageProgress: number;
  overall: number;
  note?: string;
};

// SPEC-130: what the project list shows; thumbnail is a media:// URL
type ProjectSummary = {
  id: string;
  name: string;
  dir: string;
  language: LanguageCode;
  sourceName: string;
  createdAt: string;
  thumbnail?: string;
};

// SPEC-130: one finished clip, read from stages/clips.json and exports/<clipId>.meta.json
type ClipResult = Pick<Clip, "id" | "title" | "hook" | "start" | "end" | "total" | "flags"> & {
  thumbnail?: string; // media:// URL of the first preset's thumbnail
  files: { presetId: PresetId; video: string; thumbnail: string }[]; // project-relative
};

type ProjectDetail = ProjectSummary & {
  settings: Project["settings"];
  clips: ClipResult[];
  sourceMissing: boolean;
};

// renderer → main: each channel's request and response
type EventPayloadMapping = {
  "app:get-info": { request: void; response: AppInfo };
  // SPEC-130 lists the channels added in M3–M5 (project:*, job:*, clip:*, settings:*, provider:*)
};

// main → renderer pushes; job:progress and job:changed arrive in M3 (SPEC-120)
type EventPushMapping = {
  "app:noop": never; // placeholder so the push helpers type-check before the first real push
};

type InvokeChannel = keyof EventPayloadMapping;
type PushChannel = keyof EventPushMapping;

// window.clipper, exposed by src/preload/index.ts
type ClipperApi = {
  getInfo: () => Promise<AppInfo>;
};

export type {
  AppInfo,
  ClipperApi,
  ClipResult,
  EventPayloadMapping,
  EventPushMapping,
  InvokeChannel,
  Job,
  JobProgress,
  JobStatus,
  ProjectDetail,
  ProjectSummary,
  PushChannel,
  Result,
};
