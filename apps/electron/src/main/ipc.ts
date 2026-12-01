import { basename, join } from "node:path";
import { app, dialog, shell, type BrowserWindow } from "electron";
import type { LanguageCode } from "@shared/languages";
import type { ConnectionReport, HardwareProfile, InvokeChannel, RequestOf, ResponseOf, Result, SettingsView } from "@shared/types";
import { parseRequest } from "./ipcSchemas";
import type { ClipService } from "./clips/service";
import type { ImportService } from "./imports";
import type { JobQueue } from "./jobs";
import { resolveProjectFile } from "./mediaPath";
import type { ModelDownloader } from "./models";
import type { OllamaStatus } from "./ai/ollama";
import type { Logger } from "./pipeline/log";
import type { ProjectService } from "./projects";
import type { KeyStore, SettingsStore } from "./settings";
import { ipcMainHandle } from "./utils/ipc";
import { isDev } from "./utils/isDev";

// what the handlers need; index.ts builds them once at startup
type IpcServices = {
  projects: ProjectService;
  clips: ClipService; // SPEC-150
  exportFolder: (projectName: string) => string; // SPEC-150: the default export folder
  jobs: JobQueue;
  settings: SettingsStore;
  keys: KeyStore;
  settingsView: () => Promise<SettingsView>;
  preflight: (language: LanguageCode, needsLlm?: boolean) => Promise<string[]>; // SPEC-200 R5
  testProvider: (providerId: string) => Promise<Result<{ report: ConnectionReport }>>;
  hardware: () => Promise<HardwareProfile>;
  models: ModelDownloader; // SPEC-155 M5
  imports: ImportService; // SPEC-190
  detectOllama: (baseUrl?: string) => Promise<OllamaStatus>;
  frame: (sourcePath: string, at: number) => Promise<Result<{ dataUrl: string; width: number; height: number }>>; // SPEC-085 R12
  window: () => BrowserWindow | null;
  log: Logger;
};

type Handlers = { [Key in InvokeChannel]: (request: RequestOf<Key>) => ResponseOf<Key> | Promise<ResponseOf<Key>> };

// the channels whose response is a Result: failures go back as { ok: false } instead of a rejection (R2)
const RESULT_CHANNELS = new Set<InvokeChannel>([
  "media:frame",
  "project:create",
  "project:delete",
  "project:move-all",
  "project:open-folder",
  "clip:reveal",
  "clip:open",
  "clip:get",
  "clip:update",
  "clip:reset",
  "clip:undo",
  "clip:redo",
  "clip:rerender",
  "clip:export",
  "job:start",
  "job:cancel",
  "settings:update",
  "provider:set-key",
  "provider:clear-key",
  "provider:test",
  "model:download",
  "model:cancel-download",
  "import:start",
  "import:cancel",
  "import:update-downloader",
]);

const VIDEO_EXTENSIONS = ["mp4", "mov", "mkv", "webm", "avi", "m4v", "wmv", "flv", "ts", "mts", "m2ts", "3gp"];

const MESSAGES = {
  noProject: "This project no longer exists.",
  badFile: "That file isn't part of this project.",
  saveFirst: "Save this provider first, then add its key.",
  openFailed: (reason: string) => `Windows couldn't open it: ${reason}`,
  unexpected: (reason: string) => `Something went wrong: ${reason}`,
};

function errorText(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function createHandlers(services: IpcServices): Handlers {
  const { projects, jobs, settings, keys } = services;

  // shell.openPath answers "" on success and an error text otherwise
  async function openPath(path: string): Promise<Result> {
    const error = await shell.openPath(path);
    return error === "" ? { ok: true } : { ok: false, message: MESSAGES.openFailed(error) };
  }

  function projectFile(projectId: string, file: string) {
    const row = projects.get(projectId);
    return row ? resolveProjectFile(row.dir, file) : undefined;
  }

  async function showOpen(options: Electron.OpenDialogOptions) {
    const window = services.window();
    const result = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options);
    return result.canceled ? undefined : result.filePaths[0];
  }

  return {
    "app:get-info": () => ({
      version: app.getVersion(),
      isDev: isDev(),
      versions: { electron: process.versions.electron, chrome: process.versions.chrome, node: process.versions.node },
    }),
    "dialog:pick-video": async () => {
      const path = await showOpen({ properties: ["openFile"], filters: [{ name: "Videos", extensions: VIDEO_EXTENSIONS }] });
      return path ? { path, name: basename(path) } : null;
    },
    "dialog:pick-folder": async () => (await showOpen({ properties: ["openDirectory", "createDirectory"] })) ?? null,
    "media:frame": ({ sourcePath, at }) => services.frame(sourcePath, at),
    "project:list": () => projects.list(),
    "project:get": ({ id }) => projects.detail(id),
    "project:create": async (request) => {
      const created = await projects.create(request);
      if (created.ok) await settings.update({ lastLanguage: request.language }); // SPEC-140: pre-selected next time
      return created;
    },
    "project:delete": ({ id }) => projects.remove(id),
    "project:move-all": ({ root }) => projects.moveAll(root),
    "project:open-folder": ({ id, sub }) => {
      const row = projects.get(id);
      if (!row) return { ok: false, message: MESSAGES.noProject };
      return openPath(sub ? join(row.dir, sub) : row.dir);
    },
    "clip:reveal": ({ projectId, file }) => {
      const path = projectFile(projectId, file);
      if (!path) return { ok: false, message: MESSAGES.badFile };
      shell.showItemInFolder(path);
      return { ok: true };
    },
    "clip:open": ({ projectId, file }) => {
      const path = projectFile(projectId, file);
      return path ? openPath(path) : { ok: false, message: MESSAGES.badFile };
    },
    "clip:get": ({ projectId, clipId }) => services.clips.get(projectId, clipId),
    "clip:update": ({ projectId, clipId, patch }) => services.clips.update(projectId, clipId, patch),
    "clip:reset": ({ projectId, clipId }) => services.clips.reset(projectId, clipId),
    "clip:undo": ({ projectId, clipId }) => services.clips.undo(projectId, clipId),
    "clip:redo": ({ projectId, clipId }) => services.clips.redo(projectId, clipId),
    "clip:rerender": ({ projectId, clipIds }) => jobs.enqueue(projectId, { clipIds }),
    "clip:export": ({ projectId, clipIds, folder }) => {
      const row = projects.get(projectId);
      if (!row) return { ok: false, message: MESSAGES.noProject };
      return services.clips.exportClips(projectId, clipIds, folder ?? services.exportFolder(row.name));
    },
    "job:list": () => jobs.list(),
    "job:start": ({ projectId }) => jobs.enqueue(projectId),
    "job:cancel": ({ jobId }) => jobs.cancel(jobId),
    "job:preflight": async ({ language, needsLlm }) => ({ problems: await services.preflight(language, needsLlm) }),
    "settings:get": () => services.settingsView(),
    "settings:update": async (patch) => {
      const saved = await settings.update(patch);
      return saved.ok ? { ok: true, settings: await services.settingsView() } : saved;
    },
    "provider:set-key": ({ providerId, key }) => {
      const current = settings.get();
      const known = [...current.llm.providers, ...current.transcription.providers].some((provider) => provider.id === providerId);
      return known ? keys.set(providerId, key) : { ok: false, message: MESSAGES.saveFirst };
    },
    "provider:clear-key": async ({ providerId }) => {
      await keys.remove(providerId);
      return { ok: true };
    },
    "provider:test": ({ providerId }) => services.testProvider(providerId),
    "hardware:get-profile": () => services.hardware(),
    "model:download": ({ model }) => {
      void services.models.start(model); // R17: the outcome arrives as model:download-changed
      return { ok: true };
    },
    "model:cancel-download": ({ model }) => {
      services.models.cancel(model);
      return { ok: true };
    },
    "model:downloads": () => services.models.states(),
    "ollama:detect": ({ baseUrl }) => services.detectOllama(baseUrl),
    "import:start": ({ url }) => services.imports.start(url), // SPEC-190: progress comes as import:changed
    "import:cancel": ({ importId }) => services.imports.cancel(importId),
    "import:current": () => services.imports.current(),
    "import:update-downloader": () => services.imports.updateDownloader(),
  };
}

// every renderer → main channel is registered here (SPEC-130), each request parsed first (R1)
function registerIpc(services: IpcServices) {
  const handlers = createHandlers(services);
  for (const channel of Object.keys(handlers) as InvokeChannel[]) {
    const handler = handlers[channel] as (request: unknown) => unknown;
    const returnsResult = RESULT_CHANNELS.has(channel);
    ipcMainHandle(channel, async (raw) => {
      const parsed = parseRequest(channel, raw);
      if (!parsed.ok) {
        if (returnsResult) return { ok: false, message: parsed.message };
        throw new Error(parsed.message);
      }
      try {
        return await handler(parsed.request);
      } catch (error) {
        services.log.error(`${channel} failed`, errorText(error));
        if (returnsResult) return { ok: false, message: MESSAGES.unexpected(errorText(error)) };
        throw error;
      }
    });
  }
}

export { registerIpc, RESULT_CHANNELS };
export type { IpcServices };
