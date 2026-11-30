import { existsSync } from "node:fs";
import { statfs } from "node:fs/promises";
import { join } from "node:path";
import { app, BrowserWindow, dialog, nativeImage, safeStorage, shell } from "electron";
import type { CaptionStylesFile, Preset } from "@shared/schemas";
import { OLLAMA_DEFAULT_URL } from "@shared/whisperModels";
import { ipcBroadcast } from "./utils/ipc";
import { openDatabase } from "./db";
import type { Database } from "./db";
import { detectOllama } from "./ai/ollama";
import { hardwareProfile } from "./hardware";
import { grabFrame } from "./media/frame";
import { downloadVideo, updateYtDlp } from "./media/ytdlp";
import { createImportService } from "./imports";
import { createModelDownloader } from "./models";
import { createClipService, safeFolderName } from "./clips/service";
import { registerIpc } from "./ipc";
import { createAppJobs, preflight } from "./jobs";
import { createProjectService, getProjectRow } from "./projects";
import { readCaptionStyles } from "./pipeline/captions/styles";
import { readPresets } from "./pipeline/render/presets";
import { registerMediaProtocol, registerMediaScheme } from "./protocol";
import { buildSettingsView, createKeyStore, createSettingsStore, testProvider } from "./settings";
import { createConsoleLogger } from "./utils/log";
import {
  binDir,
  captionStylesPath,
  databasePath,
  defaultProjectsRoot,
  faceModelPath,
  fontsDir,
  iconPath,
  keysFilePath,
  modelsDir,
  presetsPath,
  workerPath,
} from "./utils/paths";
import { createMainWindow, getMainWindow, showMainWindow } from "./window/mainWindow";

const EXE = ".exe";
const TEST_CONNECTION_TIMEOUT_MS = 10 * 60 * 1000; // several calls, each with SPEC-110 R4's own timeout
const FRAME_TIMEOUT_MS = 30_000; // a huge or network file can take a while to seek
const YTDLP_UPDATE_TIMEOUT_MS = 5 * 60 * 1000; // SPEC-190 R4: downloads a ~15 MB exe

const QUIT_PROMPT = {
  message: "Clipper is still making clips. Quit anyway?",
  detail: "The job continues from where it stopped next time you open Clipper.",
  buttons: ["Keep working", "Quit"],
};

// SPEC-120 / SPEC-130 / SPEC-155: build every service once, wire IPC and pushes, open the window
async function start() {
  const log = createConsoleLogger("main");
  let db: Database;
  try {
    db = openDatabase(databasePath());
  } catch (error) {
    dialog.showErrorBox("Clipper can't open its database", error instanceof Error ? error.message : String(error));
    app.quit();
    return;
  }

  const dir = binDir();
  const bins = { ffmpeg: join(dir, `ffmpeg${EXE}`), ffprobe: join(dir, `ffprobe${EXE}`), whisperCli: join(dir, `whisper-cli${EXE}`), ytDlp: join(dir, `yt-dlp${EXE}`) };
  let presetsCache: Preset[] | undefined;
  const presets = async () => (presetsCache ??= await readPresets(presetsPath(), log));
  let stylesCache: CaptionStylesFile | undefined;
  const captionStyles = async () => (stylesCache ??= await readCaptionStyles(captionStylesPath(), log)); // SPEC-090 R8

  const keys = createKeyStore({ safeStorage, file: keysFilePath(), log });
  const settings = createSettingsStore({ db, keys, log });
  const projectsRoot = () => settings.get().projectsRoot ?? defaultProjectsRoot();

  const jobs = createAppJobs({
    db,
    workerPath: workerPath(),
    log,
    settings: () => settings.get(),
    keys,
    bins,
    fontsDir: fontsDir(),
    modelsDir: modelsDir(),
    faceModel: faceModelPath(),
    presets,
    captionStyles,
    onChanged: (job) => ipcBroadcast("job:changed", job),
    onProgress: (progress) => ipcBroadcast("job:progress", progress),
    isWindowFocused: () => getMainWindow()?.isFocused() ?? false,
  });

  // SPEC-190: URL import stages its downloads next to the projects, so moving one in is a rename
  const imports = createImportService({
    stagingRoot: () => join(projectsRoot(), ".imports"),
    download: (options) => downloadVideo(bins, options),
    update: () => updateYtDlp(bins.ytDlp, AbortSignal.timeout(YTDLP_UPDATE_TIMEOUT_MS)),
    onChange: (state) => ipcBroadcast("import:changed", state),
    log,
  });
  void imports.cleanup(); // R7

  const projects = createProjectService({
    db,
    projectsRoot,
    trashItem: (path) => shell.trashItem(path),
    hasActiveJob: (projectId) => jobs.hasActiveJob(projectId),
    imports,
    log,
  });

  registerMediaProtocol((projectId) => getProjectRow(db, projectId)?.dir);
  registerIpc({
    projects,
    clips: createClipService({ projectDir: (projectId) => getProjectRow(db, projectId)?.dir, captionStyles, log }),
    exportFolder: (name) => join(app.getPath("videos"), "Clipper", safeFolderName(name)),
    jobs,
    settings,
    keys,
    settingsView: async () =>
      buildSettingsView(settings.get(), { keys, modelsDir: modelsDir(), defaultProjectsRoot: defaultProjectsRoot(), presets: await presets(), captionStyles: await captionStyles() }),
    preflight: (language, needsLlm) =>
      preflight(language, { settings: settings.get(), bins, modelsDir: modelsDir(), exists: existsSync, hasKey: async (id) => (await keys.get(id)) !== undefined, ...(needsLlm === undefined ? {} : { needsLlm }) }),
    testProvider: (providerId) => testProvider(providerId, { settings: settings.get(), keys, signal: AbortSignal.timeout(TEST_CONNECTION_TIMEOUT_MS) }),
    hardware: () => hardwareProfile(bins.ffmpeg),
    models: createModelDownloader({
      modelsDir: modelsDir(),
      fetch,
      freeBytes: async (folder) => {
        const stats = await statfs(folder);
        return stats.bavail * stats.bsize;
      },
      onChange: (state) => ipcBroadcast("model:download-changed", state),
    }),
    detectOllama: (baseUrl) => detectOllama(baseUrl ?? OLLAMA_DEFAULT_URL),
    imports,
    // SPEC-085 R12: one frame is ~100 ms of ffmpeg, light enough for main
    frame: (sourcePath, at) => grabFrame(bins, sourcePath, at, app.getPath("temp"), AbortSignal.timeout(FRAME_TIMEOUT_MS)),
    window: getMainWindow,
    log,
  });

  // SPEC-140 R9: closing mid-job asks, and Quit pauses the job so it resumes next time
  async function mayClose() {
    if (!jobs.isBusy()) return true;
    const window = getMainWindow();
    const options = { type: "warning" as const, ...QUIT_PROMPT, defaultId: 0, cancelId: 0, noLink: true };
    const { response } = window ? await dialog.showMessageBox(window, options) : await dialog.showMessageBox(options);
    if (response !== 1) return false;
    await jobs.pause();
    return true;
  }

  const icon = nativeImage.createFromPath(iconPath());
  createMainWindow(icon, mayClose);
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow(icon, mayClose);
  });

  // SPEC-120 R10: jobs that were running when Clipper stopped continue now
  jobs.recover();
}

// one instance: a second launch focuses the first window and exits
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  registerMediaScheme(); // before "ready" (SPEC-130)
  app.on("second-instance", () => showMainWindow());
  app.on("window-all-closed", () => app.quit());

  void app.whenReady().then(() => {
    app.setAppUserModelId("com.clipper.desktop");
    return start();
  });
}
