import { existsSync } from "node:fs";
import { copyFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { FacesFileSchema, PresetsFileSchema, ReframeSchema } from "@shared/schemas";
import type { Clip, Preset, Project } from "@shared/schemas";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { probeMedia } from "../../media";
import { createFaceDetector, FaceModelError } from "../../media/faces";
import type { DetectFaces } from "../../media/faces";
import { writeAss } from "../captions/ass";
import type { Logger } from "../log";
import { silentLogger } from "../log";
import { createProject, readJsonFile, writeJsonAtomic, writeTextAtomic } from "../project";
import type { ProjectPaths } from "../project";
import { createRenderStage } from "../render";
import { createRunner } from "../runner";
import type { StageContext } from "../stage";
import { makeGamingVideo, makeNoFaceVideo, makeTwoShotVideo, makeWalkingVideo, walkingFaceCenter } from "./fixtureVideos";
import { xAt } from "@shared/reframe";
import { createReframeStage, MESSAGES } from ".";

const APP_DIR = join(import.meta.dirname, "..", "..", "..", "..");
const EXE = process.platform === "win32" ? ".exe" : "";
const BIN_DIR = process.env.CLIPPER_BIN_DIR ? resolve(process.env.CLIPPER_BIN_DIR) : join(APP_DIR, "resources", "bin", "win-x64");
const bins = { ffmpeg: join(BIN_DIR, `ffmpeg${EXE}`), ffprobe: join(BIN_DIR, `ffprobe${EXE}`) };
const HAVE_BINS = existsSync(bins.ffmpeg) && existsSync(bins.ffprobe);
const MODEL = join(APP_DIR, "resources", "face", "face_detection_yunet_2023mar.onnx");

let root: string;
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "clipper-reframe-"));
  await writeFile(join(root, "x.mp4"), "not a video"); // the fake-detector tests never read it
});
afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

function clip(start: number, end: number): Clip {
  return { id: "c01", candidateId: "c01", start, end, firstSegment: 0, lastSegment: 1, title: "শিরোনাম", hook: "শুনুন", total: 80, flags: [] };
}

async function project(source: string, theClip: Clip, size = { width: 1920, height: 1080 }, extra: Partial<Project["settings"]> = {}) {
  const settings = { clipCount: 1, minSec: 1, maxSec: 60, presets: ["youtube-shorts" as const], ...extra };
  const { paths, project: made } = await createProject({ root: join(root, "projects"), sourcePath: source, language: "bn", settings });
  await writeJsonAtomic(paths.probe, {
    schemaVersion: 1,
    durationSec: 12,
    container: "mov,mp4,m4a,3gp,3g2,mj2",
    sizeBytes: 1,
    video: { streamIndex: 0, ...size, fps: 30, codec: "h264", rotation: 0 },
    audio: { streamIndex: 1, codec: "aac", sampleRate: 48000, channels: 1 },
  });
  await writeJsonAtomic(paths.clips, { schemaVersion: 1, clips: [theClip] });
  return { paths, project: made };
}

function context(paths: ProjectPaths, made: StageContext["project"], log: Logger = silentLogger): StageContext {
  return { dir: paths, project: made, signal: new AbortController().signal, progress: () => {}, log, inputHash: "test" };
}

function recordingLog() {
  const warnings: string[] = [];
  return { warnings, log: { ...silentLogger, warn: (message: string) => warnings.push(message) } };
}

describe("reframe stage with a fake detector", () => {
  it("writes the raw faces and a fill path, and reuses the faces for the same clip and model", async () => {
    const { paths, project: made } = await project(join(root, "x.mp4"), clip(1, 9));
    let calls = 0;
    const detect: DetectFaces = async ({ start, end, fps }) => {
      calls += 1;
      return Array.from({ length: Math.floor((end - start) * fps) }, (_value, index) => ({ t: index / fps, faces: [{ x: 0.45, y: 0.3, w: 0.1, h: 0.15, score: 0.9 }] }));
    };
    const stage = createReframeStage({ detectFaces: detect, modelPath: MODEL });
    const result = await stage.run(context(paths, made), "c01");
    expect(result.outputs).toEqual([paths.faces("c01"), paths.reframe("c01")]);
    const faces = await readJsonFile(paths.faces("c01"), FacesFileSchema, silentLogger);
    expect(faces).toMatchObject({ model: "face_detection_yunet_2023mar.onnx", start: 1, end: 9, fps: 4 });
    expect(faces?.samples).toHaveLength(32);
    const reframe = await readJsonFile(paths.reframe("c01"), ReframeSchema, silentLogger);
    expect(reframe).toMatchObject({ layout: "fill", sourceWidth: 1920, sourceHeight: 1080 });
    expect(reframe?.crops[0]?.keyframes[0]?.x).toBe(Math.round(0.5 * 1920 - 303));

    await stage.run(context(paths, made), "c01");
    expect(calls).toBe(1);
  });

  it("falls back to a centred crop with one warning when the model can't load", async () => {
    const { paths, project: made } = await project(join(root, "x.mp4"), clip(0, 5));
    const { warnings, log } = recordingLog();
    const stage = createReframeStage({ detectFaces: async () => Promise.reject(new FaceModelError("The face model couldn't load (x.onnx): boom")), modelPath: MODEL });
    await stage.run(context(paths, made, log), "c01");
    await stage.run(context(paths, made, log), "c01");
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain(MESSAGES.noDetector);
    expect((await readJsonFile(paths.reframe("c01"), ReframeSchema, silentLogger))?.crops).toEqual([{ width: 606, height: 1080, y: 0, keyframes: [{ t: 0, x: 657 }] }]);
  });

  it("uses a centred crop without a detector", async () => {
    const { paths, project: made } = await project(join(root, "x.mp4"), clip(0, 5));
    const { warnings, log } = recordingLog();
    await createReframeStage().run(context(paths, made, log), "c01");
    expect(warnings).toEqual([MESSAGES.noDetector]);
    expect((await readJsonFile(paths.reframe("c01"), ReframeSchema, silentLogger))?.layout).toBe("fill");
  });

  it("fails with a clear message when the video can't be read", async () => {
    const { paths, project: made } = await project(join(root, "x.mp4"), clip(0, 5));
    const stage = createReframeStage({ detectFaces: async () => Promise.reject(new Error("ffmpeg exit 1")), modelPath: MODEL });
    await expect(stage.run(context(paths, made), "c01")).rejects.toThrow(MESSAGES.unreadable);
  });
});

describe("reframe stage, gaming face reaction (SPEC-085)", () => {
  // a small, still webcam face in the bottom-right corner
  const cam: DetectFaces = async ({ start, end, fps }) =>
    Array.from({ length: Math.floor((end - start) * fps) }, (_value, index) => ({ t: index / fps, faces: [{ x: 0.84, y: 0.7, w: 0.06, h: 0.1, score: 0.9 }] }));

  async function gamingProject(facecam: StageContext["project"]["settings"]["facecam"]) {
    const made = await project(join(root, "x.mp4"), clip(1, 9));
    const withSetting = { ...made.project, settings: { ...made.project.settings, contentType: "gaming" as const, ...(facecam ? { facecam } : {}) } };
    return { paths: made.paths, project: withSetting };
  }

  async function edit(paths: ProjectPaths, patch: Record<string, unknown>) {
    await writeJsonAtomic(paths.edits("c01"), { schemaVersion: 1, updatedAt: "2026-11-30T10:00:00.000Z", ...patch });
  }

  it("records the project's placement", async () => {
    const { paths, project: made } = await gamingProject({ placement: "bottom-left" });
    await createReframeStage({ detectFaces: cam, modelPath: MODEL }).run(context(paths, made), "c01");
    expect(await readJsonFile(paths.reframe("c01"), ReframeSchema, silentLogger)).toMatchObject({ layout: "facecam", placement: "bottom-left" });
  });

  it("lets the clip's placement win, and Follow face win over both (R2)", async () => {
    const { paths, project: made } = await gamingProject({ placement: "top" });
    const stage = createReframeStage({ detectFaces: cam, modelPath: MODEL });
    await edit(paths, { facecamPlacement: "none" });
    await stage.run(context(paths, made), "c01");
    expect((await readJsonFile(paths.reframe("c01"), ReframeSchema, silentLogger))?.layout).toBe("gameplay");
    await edit(paths, { facecamPlacement: "bottom", layout: "fill" });
    await stage.run(context(paths, made), "c01");
    expect((await readJsonFile(paths.reframe("c01"), ReframeSchema, silentLogger))?.layout).toBe("fill");
  });

  it("uses a marked box even without a face detector (R3)", async () => {
    const { paths, project: made } = await gamingProject({ placement: "top", box: { x: 0.7, y: 0.6, w: 0.25, h: 0.3 } });
    const { warnings, log } = recordingLog();
    await createReframeStage().run(context(paths, made, log), "c01");
    expect(await readJsonFile(paths.reframe("c01"), ReframeSchema, silentLogger)).toMatchObject({ layout: "facecam", placement: "top" });
    expect(warnings).toEqual([]);
  });

  it("warns and shows gameplay when no webcam is found (R3)", async () => {
    const { paths, project: made } = await gamingProject({ placement: "top" });
    const { warnings, log } = recordingLog();
    await createReframeStage({ detectFaces: async () => [], modelPath: MODEL }).run(context(paths, made, log), "c01");
    expect((await readJsonFile(paths.reframe("c01"), ReframeSchema, silentLogger))?.layout).toBe("gameplay");
    expect(warnings).toEqual([MESSAGES.noCam("c01")]);
  });

  it("puts the project's face reaction setting in the cache key (R11)", async () => {
    const { project: made } = await gamingProject({ placement: "top" });
    const stage = createReframeStage();
    const other = { ...made, settings: { ...made.settings, facecam: { placement: "bottom" as const } } };
    expect(stage.settingsKey(made)).not.toEqual(stage.settingsKey(other));
  });
});

// the real detector and ffmpeg on videos whose face positions are known
describe.skipIf(!HAVE_BINS)("reframe with real YuNet + ffmpeg (skipped without the binaries)", () => {
  let presets: Preset[];
  const videos = { walking: "", twoShot: "", noFace: "", gaming: "" };
  beforeAll(async () => {
    videos.walking = join(root, "walking.mp4");
    videos.twoShot = join(root, "two-shot.mp4");
    videos.noFace = join(root, "no-face.mp4");
    videos.gaming = join(root, "gaming.mp4");
    await Promise.all([makeWalkingVideo(bins.ffmpeg, videos.walking), makeTwoShotVideo(bins.ffmpeg, videos.twoShot), makeNoFaceVideo(bins.ffmpeg, videos.noFace), makeGamingVideo(bins.ffmpeg, videos.gaming)]);
    presets = (await readJsonFile(join(APP_DIR, "resources", "presets.json"), PresetsFileSchema, silentLogger))?.presets ?? [];
  }, 120_000);

  // reframe on the "proxy" (the full video stands in for it), then render with the layout
  async function reframeAndRender(video: string, theClip: Clip, extra: Partial<Project["settings"]> = {}) {
    const { paths } = await project(video, theClip, undefined, extra);
    await copyFile(video, paths.proxy);
    const pages = [{ start: 0, end: theClip.end - theClip.start, lines: ["ক্ষমা করবেন,", "আমি স্ট্রেস নিচ্ছি না।"] }];
    await writeTextAtomic(paths.captions(theClip.id), writeAss(pages, { lang: "bn", marginV: 420, marginSide: 60 }));
    const stages = [
      createReframeStage({ detectFaces: createFaceDetector({ ffmpeg: bins.ffmpeg, modelPath: MODEL }), modelPath: MODEL }),
      createRenderStage({ bins, fontsDir: join(APP_DIR, "resources", "fonts"), presets, chooseEncoder: async () => "libx264" }),
    ];
    const result = await createRunner({ stages, log: silentLogger }).run(paths.dir, { signal: new AbortController().signal });
    expect(result, JSON.stringify(result)).toMatchObject({ ok: true });
    const reframe = await readJsonFile(paths.reframe(theClip.id), ReframeSchema, silentLogger);
    const probed = await probeMedia(bins.ffprobe, paths.exportVideo(theClip.id, "youtube-shorts"), { signal: new AbortController().signal });
    expect(probed.ok && [probed.info.video.width, probed.info.video.height]).toEqual([1080, 1920]);
    return { paths, reframe };
  }

  it("keeps the walking face inside the crop in ≥ 95% of frames, through a moving sendcmd crop", async () => {
    const theClip = clip(0.5, 11.5);
    const { paths, reframe } = await reframeAndRender(videos.walking, theClip);
    expect(reframe?.layout).toBe("fill");
    const crop = reframe?.crops[0];
    if (!crop) throw new Error("no crop");
    let inside = 0;
    const frames = Math.round((theClip.end - theClip.start) * 30);
    for (let frame = 0; frame < frames; frame += 1) {
      const t = frame / 30;
      const x = xAt(crop.keyframes, t);
      const face = walkingFaceCenter(theClip.start + t).x;
      if (face >= x && face <= x + crop.width) inside += 1;
    }
    expect(inside / frames).toBeGreaterThanOrEqual(0.95);
    expect(await readFile(paths.reframeCmd(theClip.id), "utf8")).toMatch(/^0\.000 crop x \d+;\n/);
  }, 120_000);

  it("splits the two-person shot, left person on top", async () => {
    const { reframe } = await reframeAndRender(videos.twoShot, clip(0.5, 6.5));
    expect(reframe?.layout).toBe("split");
    expect(reframe?.crops.map((crop) => crop.keyframes[0]?.x)).toEqual([0, 960]);
  }, 120_000);

  it("finds the webcam overlay in a game stream and renders facecam over gameplay (R11–R12)", async () => {
    const { reframe } = await reframeAndRender(videos.gaming, clip(0.5, 6.5));
    expect(reframe?.layout).toBe("facecam");
    const face = reframe?.crops[0];
    // the overlay sits at x 1500–1820, y 640–1040: the facecam crop covers its face
    expect(face?.keyframes[0]?.x).toBeGreaterThan(1350);
    expect(face?.y).toBeGreaterThan(550);
  }, 120_000);

  it("renders the gaming placements at 1080×1920: bottom, a corner bubble and gameplay only (SPEC-085)", async () => {
    for (const placement of ["bottom", "bottom-right", "none"] as const) {
      const { reframe } = await reframeAndRender(videos.gaming, clip(0.5, 3.5), { contentType: "gaming", facecam: { placement } });
      expect(reframe?.layout).toBe(placement === "none" ? "gameplay" : "facecam");
      if (placement !== "none") expect(reframe?.placement).toBe(placement);
    }
  }, 180_000);

  it("uses fit-blur when there is no face", async () => {
    const { reframe } = await reframeAndRender(videos.noFace, clip(0.5, 6.5));
    expect(reframe).toMatchObject({ layout: "fit-blur", crops: [] });
  }, 120_000);
});
