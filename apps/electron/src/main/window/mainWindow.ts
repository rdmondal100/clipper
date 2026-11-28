import { BrowserWindow, type NativeImage } from "electron";
import { rendererUrl } from "../utils/paths";
import { lockNavigation, secureWebPreferences, themeBackground } from "./shared";

const SIZE = { width: 1280, height: 800, minWidth: 1024, minHeight: 680 };

let mainWindow: BrowserWindow | null = null;

// SPEC-140 R9: answers whether the window may close now (it asks the user while a job runs)
type CloseGuard = () => Promise<boolean>;

function createMainWindow(icon: NativeImage, closeGuard?: CloseGuard) {
  mainWindow = new BrowserWindow({
    ...SIZE,
    show: false,
    title: "Clipper",
    icon,
    autoHideMenuBar: true,
    backgroundColor: themeBackground(),
    webPreferences: secureWebPreferences(),
  });

  mainWindow.once("ready-to-show", () => showMainWindow());
  mainWindow.on("closed", () => {
    mainWindow = null;
  });
  let allowClose = false;
  mainWindow.on("close", (event) => {
    if (allowClose || !closeGuard) return;
    event.preventDefault();
    void closeGuard().then((ok) => {
      if (!ok) return;
      allowClose = true;
      mainWindow?.close();
    });
  });

  lockNavigation(mainWindow.webContents);

  void mainWindow.loadURL(rendererUrl());
  return mainWindow;
}

function showMainWindow() {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function getMainWindow() {
  return mainWindow;
}

export { createMainWindow, getMainWindow, showMainWindow };
