// SPEC-155 M5: whisper model downloads. No Electron imports: main passes the folder and fetch.
export { createModelDownloader, MESSAGES } from "./download";
export type { DownloaderDeps, ModelDownloader } from "./download";
