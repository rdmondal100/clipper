// SPEC-070 R6: hard cuts in a stretch of video, from ffmpeg's scene score. No Electron here.
import { runTool } from "./process";

type SceneRequest = { video: string; start: number; end: number; signal: AbortSignal; threshold?: number };
type DetectCuts = (request: SceneRequest) => Promise<number[]>;

const DEFAULT_THRESHOLD = 0.35;

function sceneArgs(request: SceneRequest) {
  return [
    "-hide_banner", "-nostdin",
    "-ss", request.start.toFixed(3), "-to", request.end.toFixed(3), "-i", request.video,
    "-an", "-vf", `select='gt(scene,${request.threshold ?? DEFAULT_THRESHOLD})',showinfo`,
    "-f", "null", "-",
  ];
}

// showinfo prints one line per selected frame: "... pts_time:4.96 ..." (relative to -ss)
function parseCutTimes(stderrLines: readonly string[], offset: number) {
  return stderrLines.flatMap((line) => {
    if (!line.includes("Parsed_showinfo")) return [];
    const match = /pts_time:\s*([\d.]+)/.exec(line);
    return match ? [Math.round((offset + Number(match[1])) * 1000) / 1000] : [];
  });
}

// absolute times (on the video's timeline) of cuts between start and end; a failing ffmpeg finds none
function createSceneDetector(ffmpeg: string): DetectCuts {
  return async (request) => {
    const lines: string[] = [];
    const result = await runTool(ffmpeg, sceneArgs(request), { signal: request.signal, onStderrLine: (line) => lines.push(line), stderrLimit: 2000 });
    if (result.exitCode !== 0) return []; // R6 is polish: a missing proxy must not fail the job
    return parseCutTimes(lines, request.start);
  };
}

export { createSceneDetector, parseCutTimes, sceneArgs };
export type { DetectCuts, SceneRequest };
