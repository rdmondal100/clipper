// shared by main, preload and renderer: every IPC channel and the data it carries (SPEC-130)
import type { FacecamChoice } from "./facecam";
import type { LanguageCode, WhisperModel } from "./languages";
import type { Privacy } from "./providers";
import type { ModelDownloadState } from "./whisperModels";
import type { AppSettings, CaptionStyle, Clip, CloudTranscriptionConfig, LlmProviderConfig, PresetId, Project, Reframe, SettingsPatch, StageName, TranscriptionChoice, Word } from "./schemas";

type AppInfo = {
  version: string;
  isDev: boolean;
  versions: { electron: string; chrome: string; node: string };
};

// IPC can't carry thrown errors cleanly, so actions that can fail return a result
type Result<T extends object = object> = ({ ok: true } & T) | { ok: false; message: string };

// SPEC-190: the one URL import; main owns it and pushes every change
type ImportState =
  | { id: string; url: string; status: "downloading"; title?: string; receivedBytes: number; totalBytes?: number; fraction?: number }
  | { id: string; url: string; status: "finishing"; title?: string }
  | { id: string; url: string; status: "done"; title: string; path: string; sizeBytes: number }
  | { id: string; url: string; status: "failed"; message: string; canUpdate: boolean }
  | { id: string; url: string; status: "cancelled" };

// project:create takes a picked file or a finished import (SPEC-190)
type CreateProjectRequest = ({ sourcePath: string } | { importId: string }) & { language: LanguageCode; settings: Project["settings"] };

// SPEC-120: a pipeline run for one project, as stored in the jobs table
type JobStatus = "queued" | "running" | "done" | "failed" | "cancelled";

type Job = {
  id: string;
  projectId: string;
  kind: "full" | "clips"; // clips: SPEC-150 re-render of clipIds only
  clipIds?: string[];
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
  clipCount: number; // finished clips (0 until a run completes)
  thumbnail?: string;
};

// SPEC-130: one finished clip, read from stages/clips.json and exports/<clipId>.meta.json
type ClipResult = Pick<Clip, "id" | "title" | "hook" | "start" | "end" | "total" | "flags"> & {
  thumbnail?: string; // media:// URL of the first preset's thumbnail
  files: { presetId: PresetId; video: string; thumbnail: string }[]; // project-relative
};

// SPEC-150: everything the review page needs for one clip; times are seconds
type ClipDetail = {
  projectId: string;
  id: string;
  language: LanguageCode;
  title: string;
  hook: string;
  reason?: string; // the LLM's English explanation (SPEC-060)
  total: number;
  flags: string[];
  start: number; // effective edges on the source timeline
  end: number;
  original: { start: number; end: number }; // the pipeline's edges, before trims
  words: Word[]; // caption words on clip time (edited ones when present)
  pages: { start: number; end: number; lines: string[]; lineWords?: { text: string; start: number }[][] }[];
  nearbyWords: Word[]; // transcript words ±10 s around the clip, source time, for trim snapping
  waveform: { start: number; windowSec: number; dbfs: number[] }; // ±10 s of loudness.json
  reframe?: Reframe;
  proxy?: string; // media:// URL of the 480p proxy
  files: { presetId: PresetId; video: string; thumbnail: string }[]; // media:// URLs of the renders
  captionStyle: CaptionStyle; // resolved
  layout: "auto" | "fill" | "split" | "fit-blur" | "facecam";
  facecamPlacement: FacecamChoice | "project"; // SPEC-085 R10: the clip's override, or the project's choice
  gaming: boolean; // the project is a gaming live stream
  status?: "kept" | "discarded";
  edited: boolean;
  canUndo: boolean; // SPEC-210 R5
  canRedo: boolean;
  stale: boolean; // edited after the last render
  limits: { minSec: number; maxSec: number; durationSec: number };
};

// SPEC-150: what clip:update may change; pageTexts has one entry per caption page, lines joined by "\n"
type ClipPatch = {
  start?: number;
  end?: number;
  pageTexts?: string[];
  captionStyle?: string;
  layout?: ClipDetail["layout"];
  facecamPlacement?: ClipDetail["facecamPlacement"]; // "project" removes the override
  status?: "kept" | "discarded";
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
  captionStyles: { id: string; label: string; highlight: boolean }[]; // SPEC-090 R9
  defaultCaptionStyle: string; // the styles file's default, used when settings name none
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

// renderer → main: each channel's request and response (SPEC-130's table)
type EventPayloadMapping = {
  "app:get-info": { request: void; response: AppInfo };
  "dialog:pick-video": { request: void; response: { path: string; name: string } | null };
  "dialog:pick-folder": { request: void; response: string | null };
  "media:frame": { request: { sourcePath: string; at: number }; response: Result<{ dataUrl: string; width: number; height: number }> }; // SPEC-085 R12
  "project:list": { request: void; response: ProjectSummary[] };
  "project:get": { request: { id: string }; response: ProjectDetail | null };
  "project:create": { request: CreateProjectRequest; response: Result<{ project: ProjectSummary }> };
  "project:delete": { request: { id: string }; response: Result };
  "project:move-all": { request: { root: string }; response: Result<{ moved: number; failed: string[] }> }; // SPEC-155 R21
  "project:open-folder": { request: { id: string; sub?: "exports" }; response: Result };
  "clip:reveal": { request: { projectId: string; file: string }; response: Result };
  "clip:open": { request: { projectId: string; file: string }; response: Result };
  "clip:get": { request: { projectId: string; clipId: string }; response: Result<{ clip: ClipDetail }> };
  "clip:update": { request: { projectId: string; clipId: string; patch: ClipPatch }; response: Result<{ clip: ClipDetail }> };
  "clip:reset": { request: { projectId: string; clipId: string }; response: Result<{ clip: ClipDetail }> };
  "clip:undo": { request: { projectId: string; clipId: string }; response: Result<{ clip: ClipDetail }> }; // SPEC-210 R5
  "clip:redo": { request: { projectId: string; clipId: string }; response: Result<{ clip: ClipDetail }> };
  "clip:rerender": { request: { projectId: string; clipIds: string[] }; response: Result<{ job: Job }> };
  "clip:export": { request: { projectId: string; clipIds: string[]; folder?: string }; response: Result<{ folder: string; files: number }> };
  "job:list": { request: void; response: Job[] };
  "job:start": { request: { projectId: string }; response: Result<{ job: Job }> };
  "job:cancel": { request: { jobId: string }; response: Result };
  "job:preflight": { request: { language: LanguageCode; needsLlm?: boolean }; response: { problems: string[] } };
  "settings:get": { request: void; response: SettingsView };
  "settings:update": { request: SettingsPatch; response: Result<{ settings: SettingsView }> };
  "provider:set-key": { request: { providerId: string; key: string }; response: Result };
  "provider:clear-key": { request: { providerId: string }; response: Result };
  "provider:test": { request: { providerId: string }; response: Result<{ report: ConnectionReport }> };
  "hardware:get-profile": { request: void; response: HardwareProfile };
  "model:download": { request: { model: WhisperModel }; response: Result }; // SPEC-155 M5: progress comes by push
  "model:cancel-download": { request: { model: WhisperModel }; response: Result };
  "model:downloads": { request: void; response: ModelDownloadState[] };
  "ollama:detect": { request: { baseUrl?: string }; response: { running: boolean; models: string[] } };
  "import:start": { request: { url: string; rightsConfirmed: true }; response: Result<{ importId: string }> }; // SPEC-190: progress comes by push
  "import:cancel": { request: { importId: string }; response: Result };
  "import:current": { request: void; response: ImportState | null };
  "import:update-downloader": { request: void; response: Result<{ message: string }> }; // SPEC-190 R4
};

// main → renderer pushes (SPEC-120 R8)
type EventPushMapping = {
  "job:changed": Job;
  "job:progress": JobProgress;
  "model:download-changed": ModelDownloadState; // SPEC-155 R17
  "import:changed": ImportState; // SPEC-190
};

type InvokeChannel = keyof EventPayloadMapping;
type PushChannel = keyof EventPushMapping;
type RequestOf<Key extends InvokeChannel> = EventPayloadMapping[Key]["request"];
type ResponseOf<Key extends InvokeChannel> = EventPayloadMapping[Key]["response"];

// a channel without a request takes no argument
type InvokeArgs<Key extends InvokeChannel> = RequestOf<Key> extends void ? [] : [request: RequestOf<Key>];

// window.clipper, exposed by src/preload/index.ts (SPEC-130 R4)
type ClipperApi = {
  invoke: <Key extends InvokeChannel>(channel: Key, ...args: InvokeArgs<Key>) => Promise<ResponseOf<Key>>;
  on: <Key extends PushChannel>(channel: Key, listener: (payload: EventPushMapping[Key]) => void) => () => void;
  pathForFile: (file: File) => string; // drag and drop: a sandboxed page can't read File.path
};

export type {
  AppInfo,
  Check,
  ConnectionReport,
  CreateProjectRequest,
  HardwareProfile,
  ImportState,
  KeyStatus,
  SettingsView,
  ClipperApi,
  ClipDetail,
  ClipPatch,
  ClipResult,
  EventPayloadMapping,
  EventPushMapping,
  InvokeArgs,
  InvokeChannel,
  Job,
  JobProgress,
  JobStatus,
  ProjectDetail,
  ProjectSummary,
  PushChannel,
  RequestOf,
  ResponseOf,
  Result,
};
