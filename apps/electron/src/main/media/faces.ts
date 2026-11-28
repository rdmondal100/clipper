// SPEC-080 / ADR-0009: faces in video frames with YuNet on onnxruntime-node. No Electron here.
import { spawn } from "node:child_process";
import { basename } from "node:path";

type FaceBox = { x: number; y: number; w: number; h: number; score: number }; // normalized to the frame, 0–1
type FaceSample = { t: number; faces: FaceBox[] }; // t: seconds from the start of the request
type DetectRequest = { video: string; start: number; end: number; fps: number; aspect: number; signal: AbortSignal };
type DetectFaces = (request: DetectRequest) => Promise<FaceSample[]>;

type Tensor = { data: Float32Array | ArrayLike<number> };
type YunetOutputs = Record<string, Tensor>;

const SIZE = 640; // the model's fixed input: 1×3×640×640, BGR, 0–255
const STRIDES = [8, 16, 32] as const;
const SCORE_THRESHOLD = 0.6;
const NMS_IOU = 0.3;
const FRAME_BYTES = SIZE * SIZE * 3;

type PixelBox = { x: number; y: number; w: number; h: number; score: number };

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

function iou(a: PixelBox, b: PixelBox) {
  const left = Math.max(a.x, b.x);
  const top = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.w, b.x + b.w);
  const bottom = Math.min(a.y + a.h, b.y + b.h);
  const inter = Math.max(0, right - left) * Math.max(0, bottom - top);
  const union = a.w * a.h + b.w * b.h - inter;
  return union > 0 ? inter / union : 0;
}

// best first; a box overlapping a kept one by more than NMS_IOU is the same face
function nms(boxes: PixelBox[]) {
  const kept: PixelBox[] = [];
  for (const box of [...boxes].sort((a, b) => b.score - a.score)) {
    if (kept.every((other) => iou(box, other) <= NMS_IOU)) kept.push(box);
  }
  return kept;
}

// OpenCV FaceDetectorYN's decoding for the 2023mar model: per anchor, score = √(cls·obj),
// centre = (cell + offset)·stride, size = e^v·stride
function decodeYunet(outputs: YunetOutputs) {
  const boxes: PixelBox[] = [];
  for (const stride of STRIDES) {
    const cols = SIZE / stride;
    const cls = outputs[`cls_${stride}`]?.data;
    const obj = outputs[`obj_${stride}`]?.data;
    const bbox = outputs[`bbox_${stride}`]?.data;
    if (!cls || !obj || !bbox) throw new Error(`YuNet output for stride ${stride} is missing`);
    for (let index = 0; index < cols * cols; index += 1) {
      const score = Math.sqrt(clamp01(cls[index] ?? 0) * clamp01(obj[index] ?? 0));
      if (score < SCORE_THRESHOLD) continue;
      const row = Math.floor(index / cols);
      const col = index % cols;
      const cx = (col + (bbox[index * 4] ?? 0)) * stride;
      const cy = (row + (bbox[index * 4 + 1] ?? 0)) * stride;
      const w = Math.exp(bbox[index * 4 + 2] ?? 0) * stride;
      const h = Math.exp(bbox[index * 4 + 3] ?? 0) * stride;
      boxes.push({ x: cx - w / 2, y: cy - h / 2, w, h, score });
    }
  }
  return nms(boxes);
}

// the frame is letterboxed: scaled to fit 640×640, padding right and bottom
function contentSize(aspect: number) {
  const even = (value: number) => Math.max(2, 2 * Math.round(value / 2));
  return aspect >= 1 ? { width: SIZE, height: Math.min(SIZE, even(SIZE / aspect)) } : { width: Math.min(SIZE, even(SIZE * aspect)), height: SIZE };
}

// pixel boxes in the 640×640 input → boxes normalized to the video frame; ones centred in the padding go
function toFrame(boxes: readonly PixelBox[], aspect: number): FaceBox[] {
  const { width, height } = contentSize(aspect);
  return boxes.flatMap((box) => {
    const cx = (box.x + box.w / 2) / width;
    const cy = (box.y + box.h / 2) / height;
    if (cx > 1 || cy > 1) return [];
    const x = clamp01(box.x / width);
    const y = clamp01(box.y / height);
    const round = (value: number) => Math.round(value * 10_000) / 10_000;
    return [{ x: round(x), y: round(y), w: round(clamp01((box.x + box.w) / width) - x), h: round(clamp01((box.y + box.h) / height) - y), score: round(box.score) }];
  });
}

// bgr24 HWC bytes → float32 NCHW, as the model wants it
function toInput(frame: Uint8Array, target: Float32Array) {
  const plane = SIZE * SIZE;
  for (let pixel = 0; pixel < plane; pixel += 1) {
    target[pixel] = frame[pixel * 3] ?? 0;
    target[plane + pixel] = frame[pixel * 3 + 1] ?? 0;
    target[2 * plane + pixel] = frame[pixel * 3 + 2] ?? 0;
  }
  return target;
}

function frameArgs(request: DetectRequest) {
  const { width, height } = contentSize(request.aspect);
  return [
    "-hide_banner", "-loglevel", "error", "-nostdin",
    "-ss", request.start.toFixed(3), "-to", request.end.toFixed(3), "-i", request.video,
    "-an", "-vf", `fps=${request.fps},scale=${width}:${height},pad=${SIZE}:${SIZE}:0:0`,
    "-f", "rawvideo", "-pix_fmt", "bgr24", "pipe:1",
  ];
}

type Session = { run: (frame: Float32Array) => Promise<YunetOutputs> };

// the model or the native runtime can't load: reframe falls back to a centre crop (SPEC-080 Errors)
class FaceModelError extends Error {
  override name = "FaceModelError";
}

// the native runtime loads on first use, so code paths without faces never pay for it
async function openSession(modelPath: string): Promise<Session> {
  let ort: typeof import("onnxruntime-node");
  let session: import("onnxruntime-node").InferenceSession;
  try {
    ort = await import("onnxruntime-node");
    session = await ort.InferenceSession.create(modelPath, { executionProviders: ["cpu"] });
  } catch (error) {
    throw new FaceModelError(`The face model couldn't load (${basename(modelPath)}): ${error instanceof Error ? error.message : String(error)}`);
  }
  const inputName = session.inputNames[0] ?? "input";
  return {
    run: async (frame) => (await session.run({ [inputName]: new ort.Tensor("float32", frame, [1, 3, SIZE, SIZE]) })) as unknown as YunetOutputs,
  };
}

function createFaceDetector(deps: { ffmpeg: string; modelPath: string }): DetectFaces {
  let session: Promise<Session> | undefined;
  return async (request) => {
    request.signal.throwIfAborted();
    session ??= openSession(deps.modelPath);
    const model = await session.catch((error: unknown) => {
      session = undefined; // a later clip may try again
      throw error;
    });

    const child = spawn(deps.ffmpeg, frameArgs(request), { windowsHide: true, stdio: ["ignore", "pipe", "pipe"], signal: request.signal });
    let stderr = "";
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (text: string) => {
      stderr = (stderr + text).slice(-2000);
    });
    const closed = new Promise<number | null>((resolve, reject) => {
      child.on("error", (error) => reject(error.name === "AbortError" ? error : new Error(`Could not start ${basename(deps.ffmpeg)}`)));
      child.on("close", resolve);
    });

    const samples: FaceSample[] = [];
    const input = new Float32Array(3 * SIZE * SIZE);
    let pending: Buffer = Buffer.alloc(0);
    try {
      // for-await pulls one chunk at a time: ffmpeg waits while a frame is being detected
      for await (const chunk of child.stdout as AsyncIterable<Buffer>) {
        pending = pending.length === 0 ? chunk : Buffer.concat([pending, chunk]);
        while (pending.length >= FRAME_BYTES) {
          const frame = pending.subarray(0, FRAME_BYTES);
          const outputs = await model.run(toInput(frame, input));
          samples.push({ t: Math.round((samples.length / request.fps) * 1000) / 1000, faces: toFrame(decodeYunet(outputs), request.aspect) });
          pending = Buffer.from(pending.subarray(FRAME_BYTES));
        }
      }
    } catch (error) {
      child.kill();
      throw error;
    }
    const exitCode = await closed;
    request.signal.throwIfAborted();
    if (exitCode !== 0) throw new Error(`ffmpeg couldn't read the video for face detection (exit ${exitCode}): ${stderr.trim().split(/\r?\n/).slice(-2).join(" | ")}`);
    return samples;
  };
}

export { contentSize, createFaceDetector, decodeYunet, FaceModelError, frameArgs, iou, nms, toFrame };
export type { DetectFaces, DetectRequest, FaceBox, FaceSample, YunetOutputs };
