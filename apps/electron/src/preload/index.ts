import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from "electron";
import { isInvokeChannel, isPushChannel } from "@shared/channels";
import type { ClipperApi, EventPushMapping, PushChannel } from "@shared/types";

// SPEC-130 R4: the only bridge to main. Channel names are checked against the declared lists, so
// the page can't reach any other ipcMain handler even if its code were changed
const clipper: ClipperApi = {
  invoke: (channel, ...args) => {
    if (!isInvokeChannel(channel)) return Promise.reject(new Error(`Unknown channel ${String(channel)}`));
    return ipcRenderer.invoke(channel, ...args);
  },
  on: <Key extends PushChannel>(channel: Key, listener: (payload: EventPushMapping[Key]) => void) => {
    if (!isPushChannel(channel)) throw new Error(`Unknown push channel ${String(channel)}`);
    const wrapped = (_event: IpcRendererEvent, payload: EventPushMapping[Key]) => listener(payload);
    ipcRenderer.on(channel, wrapped);
    return () => {
      ipcRenderer.off(channel, wrapped);
    };
  },
  pathForFile: (file) => webUtils.getPathForFile(file),
};

contextBridge.exposeInMainWorld("clipper", clipper);
