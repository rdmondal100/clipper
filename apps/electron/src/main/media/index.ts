// thin, typed wrappers around the command-line tools, used by pipeline stages (no Electron here):
//   process.ts              spawn with cancel (signal) and streamed stdout
//   ffmpeg.ts / ffprobe.ts  SPEC-030, SPEC-100  (progress via -progress pipe:1, cancel via signal)
//   whisper.ts              SPEC-040
//   faces.ts                SPEC-080 (YuNet on onnxruntime-node, ADR-0009)
//   ytdlp.ts                SPEC-190 (URL import: download, error kinds, self-update)

type Bins = {
  ffmpeg: string;
  ffprobe: string;
  whisperCli: string;
  ytDlp: string;
};

export { createFaceDetector, FaceModelError } from "./faces";
export type { DetectFaces, DetectRequest, FaceBox, FaceSample } from "./faces";
export { createProgressReader, isDiskFull, runFfmpeg } from "./ffmpeg";
export type { FfmpegOptions, FfmpegResult } from "./ffmpeg";
export { parseFrameRate, parseProbe, probeMedia } from "./ffprobe";
export type { ProbeInfo, ProbeResult } from "./ffprobe";
export { runTool } from "./process";
export type { ToolOptions, ToolResult } from "./process";
export { downloadVideo, updateYtDlp } from "./ytdlp";
export type { DownloadProgress, DownloadResult, YtDlpErrorKind } from "./ytdlp";
export type { Bins };
