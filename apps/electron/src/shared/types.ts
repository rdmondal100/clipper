// shared by main, preload and renderer: every IPC channel and the data it carries (SPEC-130)
import type { LanguageCode, WhisperModel } from "./languages";
import type { Privacy } from "./providers";
import type { AppSettings, Clip, CloudTranscriptionConfig, LlmProviderConfig, PresetId, Project, StageName, TranscriptionChoice } from "./schemas";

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

// SPEC-110 R6: all the renderer ever learns about a key
type KeyStatus = { hasKey: boolean; last4?: string };

// SPEC-110 R7: one check of Test connection
type Check = { status: "pass" } | { status: "fail"; message: string } | { status: "skipped" };

type ConnectionReport = {
  reachable: Check;
  structuredOutput: Check;
  languages: Record<LanguageCode, Check>;
  averageLatencyMs?: number; // over the calls that answered
  outputTokensPerSecond?: number;
};

// SPEC-155: the settings as the renderer may see them — key status instead of keys
type SettingsView = {
  settings: AppSettings;
  llmProviders: (LlmProviderConfig & { key: KeyStatus; privacy: Privacy })[];
  transcriptionProviders: (CloudTranscriptionConfig & { key: KeyStatus })[];
  transcriptionByLanguage: Record<LanguageCode, TranscriptionChoice>; // stored choice or the default
  installedWhisperModels: WhisperModel[];
  modelsDir: string;
  projectsRoot: string; // the one in use (stored or default)
  presets: { id: PresetId; label: string }[];
};

// SPEC-155 R8, R9
type HardwareProfile = {
  profile: "lite" | "balanced" | "power";
  gpus: { name: string; vramGb?: number }[];
  ramGb: number;
  threads: number;
  encoder?: string;
  reasons: string[];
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
  Check,
  ConnectionReport,
  HardwareProfile,
  KeyStatus,
  SettingsView,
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
