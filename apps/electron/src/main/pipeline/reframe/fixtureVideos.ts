// SPEC-080 test videos, made with ffmpeg from two public-domain NASA portraits (fixtures/faces-src).
// The face position in each frame is known exactly, so tests can measure the crop against it.
// Used by integration tests only; the app never imports this file.
import { join } from "node:path";
import { runTool } from "../../media";

const APP_DIR = join(import.meta.dirname, "..", "..", "..", "..");
const PORTRAITS = join(APP_DIR, "fixtures", "faces-src");
const FRAME = { width: 1920, height: 1080 };
const FACE_HEIGHT = 700; // portrait height in the frame (portraits are 4:5)
const FACE_WIDTH = (FACE_HEIGHT * 4) / 5;
// where each face sits inside its portrait, measured with YuNet (centre, relative to the portrait)
const FACE_IN = { sunita: { x: 0.462, y: 0.325 }, kalpana: { x: 0.491, y: 0.339 } };
const WALK_SEC = 12;

// left edge of the walking portrait at time t: one smooth trip right and back
function walkLeft(t: number) {
  return 100 + 1260 * (0.5 - 0.5 * Math.cos((2 * Math.PI * t) / WALK_SEC));
}

// the face centre (source pixels) in the walking video at time t
function walkingFaceCenter(t: number) {
  return { x: walkLeft(t) + FACE_IN.sunita.x * FACE_WIDTH, y: 150 + FACE_IN.sunita.y * FACE_HEIGHT };
}

const TWO_SHOT = { leftX: 150, rightX: 1210, y: 150 };

async function ffmpegOk(ffmpeg: string, args: string[]) {
  const result = await runTool(ffmpeg, ["-hide_banner", "-loglevel", "error", "-y", ...args]);
  if (result.exitCode !== 0) throw new Error(`ffmpeg failed: ${result.stderr}`);
}

const ENCODE = ["-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-r", "30"];
const AUDIO = ["-f", "lavfi", "-i", "sine=frequency=220:sample_rate=48000"];

async function makeWalkingVideo(ffmpeg: string, out: string) {
  const x = `100+1260*(0.5-0.5*cos(2*PI*t/${WALK_SEC}))`;
  await ffmpegOk(ffmpeg, [
    "-f", "lavfi", "-i", `color=c=0x2a3b4c:s=${FRAME.width}x${FRAME.height}:r=30:d=${WALK_SEC}`,
    "-loop", "1", "-i", join(PORTRAITS, "sunita.jpg"), ...AUDIO,
    "-filter_complex", `[1:v]scale=${FACE_WIDTH}:${FACE_HEIGHT}[p];[0:v][p]overlay=x='${x}':y=150:shortest=1[v]`,
    "-map", "[v]", "-map", "2:a", "-t", String(WALK_SEC), ...ENCODE, "-c:a", "aac", out,
  ]);
}

async function makeTwoShotVideo(ffmpeg: string, out: string, seconds = 8) {
  await ffmpegOk(ffmpeg, [
    "-f", "lavfi", "-i", `color=c=0x2a3b4c:s=${FRAME.width}x${FRAME.height}:r=30:d=${seconds}`,
    "-loop", "1", "-i", join(PORTRAITS, "sunita.jpg"),
    "-loop", "1", "-i", join(PORTRAITS, "kalpana.jpg"), ...AUDIO,
    "-filter_complex",
    `[1:v]scale=${FACE_WIDTH}:${FACE_HEIGHT}[a];[2:v]scale=${FACE_WIDTH}:${FACE_HEIGHT}[b];` +
      `[0:v][a]overlay=x=${TWO_SHOT.leftX}:y=${TWO_SHOT.y}:shortest=1[l];[l][b]overlay=x=${TWO_SHOT.rightX}:y=${TWO_SHOT.y}:shortest=1[v]`,
    "-map", "[v]", "-map", "3:a", "-t", String(seconds), ...ENCODE, "-c:a", "aac", out,
  ]);
}

// a game stream: moving test pattern as gameplay, a webcam overlay (portrait) in the bottom-right corner
const FACECAM = { x: 1500, y: 640, height: 400 };
async function makeGamingVideo(ffmpeg: string, out: string, seconds = 8) {
  const width = (FACECAM.height * 4) / 5;
  await ffmpegOk(ffmpeg, [
    "-f", "lavfi", "-i", `testsrc2=s=${FRAME.width}x${FRAME.height}:r=30:d=${seconds}`,
    "-loop", "1", "-i", join(PORTRAITS, "sunita.jpg"), ...AUDIO,
    "-filter_complex", `[1:v]scale=${width}:${FACECAM.height}[cam];[0:v][cam]overlay=x=${FACECAM.x}:y=${FACECAM.y}:shortest=1[v]`,
    "-map", "[v]", "-map", "2:a", "-t", String(seconds), ...ENCODE, "-c:a", "aac", out,
  ]);
}

// slides-like: shapes and colour, no face
async function makeNoFaceVideo(ffmpeg: string, out: string, seconds = 8) {
  await ffmpegOk(ffmpeg, [
    "-f", "lavfi", "-i", `color=c=0x1e293b:s=${FRAME.width}x${FRAME.height}:r=30:d=${seconds}`, ...AUDIO,
    "-vf", "drawbox=x=200:y=200:w=1500:h=120:color=0xf59e0b:t=fill,drawbox=x=200:y=420:w=1100:h=60:color=0x94a3b8:t=fill,drawbox=x=200:y=520:w=900:h=60:color=0x94a3b8:t=fill",
    "-map", "0:v", "-map", "1:a", "-t", String(seconds), ...ENCODE, "-c:a", "aac", out,
  ]);
}

export { FACE_IN, FACE_WIDTH, FACECAM, FRAME, makeGamingVideo, makeNoFaceVideo, makeTwoShotVideo, makeWalkingVideo, TWO_SHOT, walkingFaceCenter, WALK_SEC };
