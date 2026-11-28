import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FACE_IN, FACE_WIDTH, FRAME, makeTwoShotVideo, TWO_SHOT } from "../pipeline/reframe/fixtureVideos";
import { contentSize, createFaceDetector, decodeYunet, frameArgs, iou, nms, toFrame } from "./faces";
import type { YunetOutputs } from "./faces";

// fake model outputs: every anchor scores 0 except the ones given
function outputs(anchors: Array<{ stride: 8 | 16 | 32; row: number; col: number; score: number; box: [number, number, number, number] }>): YunetOutputs {
  const result: YunetOutputs = {};
  for (const stride of [8, 16, 32] as const) {
    const count = (640 / stride) ** 2;
    const cls = new Float32Array(count);
    const obj = new Float32Array(count);
    const bbox = new Float32Array(count * 4);
    for (const anchor of anchors.filter((item) => item.stride === stride)) {
      const index = anchor.row * (640 / stride) + anchor.col;
      cls[index] = anchor.score;
      obj[index] = anchor.score;
      bbox.set(anchor.box, index * 4);
    }
    result[`cls_${stride}`] = { data: cls };
    result[`obj_${stride}`] = { data: obj };
    result[`bbox_${stride}`] = { data: bbox };
  }
  return result;
}

describe("decodeYunet", () => {
  it("turns an anchor into a pixel box: centre = (cell + offset) × stride, size = e^v × stride", () => {
    const [box] = decodeYunet(outputs([{ stride: 16, row: 10, col: 20, score: 0.9, box: [0.5, 0.5, Math.log(4), Math.log(5)] }]));
    expect(box).toMatchObject({ score: expect.closeTo(0.9, 5) });
    expect(box?.x).toBeCloseTo(20.5 * 16 - 32);
    expect(box?.y).toBeCloseTo(10.5 * 16 - 40);
    expect(box?.w).toBeCloseTo(64);
    expect(box?.h).toBeCloseTo(80);
  });

  it("drops anchors under the 0.6 score and merges overlapping ones (NMS)", () => {
    const boxes = decodeYunet(
      outputs([
        { stride: 8, row: 20, col: 20, score: 0.95, box: [0, 0, Math.log(10), Math.log(12)] },
        { stride: 8, row: 20, col: 21, score: 0.9, box: [0, 0, Math.log(10), Math.log(12)] }, // same face, one cell over
        { stride: 32, row: 3, col: 15, score: 0.8, box: [0, 0, 2, 2] }, // another face
        { stride: 8, row: 60, col: 60, score: 0.5, box: [0, 0, 1, 1] }, // too weak
      ]),
    );
    expect(boxes.map((box) => box.score.toFixed(2))).toEqual(["0.95", "0.80"]);
  });

  it("says which output is missing", () => {
    expect(() => decodeYunet({})).toThrow(/stride 8/);
  });
});

describe("nms and iou", () => {
  it("keeps separate faces and drops duplicates", () => {
    const a = { x: 0, y: 0, w: 10, h: 10, score: 0.9 };
    expect(iou(a, a)).toBe(1);
    expect(iou(a, { ...a, x: 20 })).toBe(0);
    expect(nms([a, { ...a, x: 1, score: 0.8 }, { ...a, x: 50, score: 0.7 }])).toHaveLength(2);
  });
});

describe("letterbox", () => {
  it("fits 16:9 into 640 wide and 9:16 into 640 tall, even sizes", () => {
    expect(contentSize(16 / 9)).toEqual({ width: 640, height: 360 });
    expect(contentSize(9 / 16)).toEqual({ width: 360, height: 640 });
    expect(contentSize(4 / 3)).toEqual({ width: 640, height: 480 });
  });

  it("maps boxes back to the frame and drops ones in the padding", () => {
    const faces = toFrame(
      [
        { x: 320, y: 90, w: 64, h: 72, score: 0.9 },
        { x: 300, y: 500, w: 40, h: 40, score: 0.9 }, // centre below the 360-high picture
      ],
      16 / 9,
    );
    expect(faces).toEqual([{ x: 0.5, y: 0.25, w: 0.1, h: 0.2, score: 0.9 }]);
  });

  it("asks ffmpeg for exactly that letterbox at the sample rate", () => {
    const args = frameArgs({ video: "v.mp4", start: 10, end: 20.5, fps: 4, aspect: 16 / 9, signal: new AbortController().signal });
    expect(args.join(" ")).toContain("-ss 10.000 -to 20.500 -i v.mp4");
    expect(args.join(" ")).toContain("fps=4,scale=640:360,pad=640:640:0:0");
    expect(args.slice(-5)).toEqual(["-f", "rawvideo", "-pix_fmt", "bgr24", "pipe:1"]);
  });
});

// the real model on a real ffmpeg decode; skipped without ffmpeg
const APP_DIR = join(import.meta.dirname, "..", "..", "..");
const EXE = process.platform === "win32" ? ".exe" : "";
const BIN_DIR = process.env.CLIPPER_BIN_DIR ? resolve(process.env.CLIPPER_BIN_DIR) : join(APP_DIR, "resources", "bin", "win-x64");
const FFMPEG = join(BIN_DIR, `ffmpeg${EXE}`);
const MODEL = join(APP_DIR, "resources", "face", "face_detection_yunet_2023mar.onnx");

describe.skipIf(!existsSync(FFMPEG))("createFaceDetector (real YuNet)", () => {
  let dir: string;
  let video: string;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "clipper-faces-"));
    video = join(dir, "two-shot.mp4");
    await makeTwoShotVideo(FFMPEG, video, 3);
  }, 60_000);
  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("finds both portraits in every sample, where they are", async () => {
    const detect = createFaceDetector({ ffmpeg: FFMPEG, modelPath: MODEL });
    const samples = await detect({ video, start: 0.5, end: 2.5, fps: 4, aspect: 16 / 9, signal: new AbortController().signal });
    expect(samples.map((sample) => sample.t)).toEqual([0, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75]);
    const leftX = (TWO_SHOT.leftX + FACE_IN.sunita.x * FACE_WIDTH) / FRAME.width;
    const rightX = (TWO_SHOT.rightX + FACE_IN.kalpana.x * FACE_WIDTH) / FRAME.width;
    for (const sample of samples) {
      const centres = sample.faces.map((face) => face.x + face.w / 2).sort((a, b) => a - b);
      expect(centres).toHaveLength(2);
      expect(centres[0]).toBeCloseTo(leftX, 1);
      expect(centres[1]).toBeCloseTo(rightX, 1);
    }
  }, 60_000);

  it("stops when the signal aborts", async () => {
    const detect = createFaceDetector({ ffmpeg: FFMPEG, modelPath: MODEL });
    await expect(detect({ video, start: 0, end: 3, fps: 4, aspect: 16 / 9, signal: AbortSignal.abort() })).rejects.toThrow();
  });

  it("explains a video ffmpeg can't read", async () => {
    const detect = createFaceDetector({ ffmpeg: FFMPEG, modelPath: MODEL });
    await expect(detect({ video: join(dir, "nope.mp4"), start: 0, end: 1, fps: 4, aspect: 16 / 9, signal: new AbortController().signal })).rejects.toThrow(/couldn't read the video/);
  });
});
