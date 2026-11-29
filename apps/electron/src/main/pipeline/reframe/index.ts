import { basename } from "node:path";
import { ClipsSchema, FacesFileSchema, ProbeSchema, ReframeSchema } from "@shared/schemas";
import type { FacecamChoice } from "@shared/facecam";
import type { FacesFile, Project, Reframe } from "@shared/schemas";
import type { DetectFaces, FaceSample } from "../../media/faces";
import { applyEdits, readEdits, readJsonFile, writeJsonAtomic } from "../project";
import type { Stage, StageContext } from "../stage";
import { centredCrop, planReframe } from "./path";
import type { Gaming, ReframePlan } from "./path";

type ReframeDeps = {
  detectFaces?: DetectFaces; // absent (tests, or no model): a static centre crop
  modelPath?: string; // its file name keys the cache (R10)
};

const SAMPLE_FPS = 4;
const RULES_VERSION = 2; // bump with the tracking/path rules (R10); 2: SPEC-085 gaming placements

const MESSAGES = {
  noProbe: "The ingest results are missing or damaged. Run ingest again (--force ingest).",
  noClips: "The clip list is missing or damaged. Run snap again (--force snap).",
  noClip: (id: string) => `Clip ${id} is not in the clip list. Run snap again (--force snap).`,
  unreadable: "Couldn't read the video to find faces. Run ingest again (--force ingest).",
  noDetector: "Face detection isn't available, so clips use a centred crop.",
  noCam: (id: string) => `No webcam found in clip ${id}; it shows gameplay only. Mark the webcam in the project to fix this.`,
};

// SPEC-085 R2: the clip's face reaction choice wins over the project's; neither = SPEC-080 as before
function gamingChoice(project: Project, clipPlacement: FacecamChoice | undefined): Gaming | undefined {
  const placement = clipPlacement ?? project.settings.facecam?.placement;
  if (!placement) return undefined;
  return { placement, box: project.settings.facecam?.box };
}

// raw detections are kept apart from the path, so changing the path rules never re-detects
async function faceSamples(deps: ReframeDeps, ctx: StageContext, clipId: string, range: { start: number; end: number }, aspect: number): Promise<FaceSample[]> {
  const detect = deps.detectFaces;
  if (!detect) return [];
  const model = basename(deps.modelPath ?? "face-model");
  const file = ctx.dir.faces(clipId);
  const cached = await readJsonFile(file, FacesFileSchema, ctx.log);
  if (cached && cached.model === model && cached.start === range.start && cached.end === range.end && cached.fps === SAMPLE_FPS) return cached.samples;

  let samples: FaceSample[];
  try {
    samples = await detect({ video: ctx.dir.proxy, start: range.start, end: range.end, fps: SAMPLE_FPS, aspect, signal: ctx.signal });
  } catch (error) {
    if (ctx.signal.aborted || (error instanceof Error && error.name === "FaceModelError")) throw error;
    ctx.log.warn(error instanceof Error ? error.message : String(error));
    throw new Error(MESSAGES.unreadable);
  }
  const record: FacesFile = { schemaVersion: 1, model, start: range.start, end: range.end, fps: SAMPLE_FPS, samples };
  await writeJsonAtomic(file, FacesFileSchema.parse(record));
  return samples;
}

async function runReframe(deps: ReframeDeps, ctx: StageContext, clipId: string, state: { warned: boolean }) {
  const { dir, log } = ctx;
  const probe = await readJsonFile(dir.probe, ProbeSchema, log);
  if (!probe) throw new Error(MESSAGES.noProbe);
  const clips = await readJsonFile(dir.clips, ClipsSchema, log);
  if (!clips) throw new Error(MESSAGES.noClips);
  const listed = clips.clips.find((item) => item.id === clipId);
  const clip = listed && applyEdits(listed, await readEdits(dir, clipId, log)); // SPEC-150: the user's edits win
  if (!clip) throw new Error(MESSAGES.noClip(clipId));

  const source = { width: probe.video.width, height: probe.video.height, durationSec: clip.end - clip.start };
  const layout = clip.edits?.layout; // SPEC-150 R8: "auto" or absent = SPEC-080's own choice
  const forced = layout === "auto" ? undefined : layout;
  const gaming = gamingChoice(ctx.project, clip.edits?.facecamPlacement);
  // SPEC-085 R3: a marked box (or no cam at all) needs no detector
  const needsNoFaces = gaming !== undefined && (gaming.box !== undefined || gaming.placement === "none");
  const withoutFaces = (warning: string): ReframePlan => {
    if (needsNoFaces) return planReframe([], source, forced, gaming);
    if (!state.warned) log.warn(warning);
    state.warned = true;
    return { layout: "fill", crops: [centredCrop(source)] };
  };
  let plan: ReframePlan;
  const outputs: string[] = [];
  if (!deps.detectFaces) {
    plan = withoutFaces(MESSAGES.noDetector);
  } else if (needsNoFaces) {
    plan = planReframe([], source, forced, gaming);
  } else {
    try {
      const samples = await faceSamples(deps, ctx, clipId, { start: clip.start, end: clip.end }, source.width / source.height);
      outputs.push(dir.faces(clipId));
      plan = planReframe(samples, source, forced, gaming);
    } catch (error) {
      // SPEC-080 Errors: a model that can't load is a warning, not a failed job
      if (!(error instanceof Error && error.name === "FaceModelError")) throw error;
      plan = withoutFaces(`${error.message}. ${MESSAGES.noDetector}`);
    }
  }
  if (plan.noCam) log.warn(MESSAGES.noCam(clipId));

  const reframe: Reframe = {
    schemaVersion: 1,
    layout: plan.layout,
    ...(plan.placement ? { placement: plan.placement } : {}),
    sourceWidth: source.width,
    sourceHeight: source.height,
    crops: plan.crops,
  };
  await writeJsonAtomic(dir.reframe(clipId), ReframeSchema.parse(reframe));
  log.info(`Reframe ${clipId}: ${plan.layout}${plan.crops[0] ? `, ${plan.crops[0].keyframes.length} keyframe(s)` : ""}`);
  return { outputs: [...outputs, dir.reframe(clipId)] };
}

// SPEC-080: a 9:16 crop path per clip that follows the speaker, or a split / blurred-fit layout
function createReframeStage(deps: ReframeDeps = {}): Stage {
  const state = { warned: false };
  return {
    name: "reframe",
    version: 1,
    perClip: true,
    readsSource: false,
    settingsKey: (project) => ({
      sampleFps: SAMPLE_FPS,
      model: deps.detectFaces ? basename(deps.modelPath ?? "face-model") : null,
      rules: RULES_VERSION,
      facecam: project.settings.facecam ?? null, // SPEC-085 R11
    }),
    run: (ctx, clipId) => (clipId === undefined ? Promise.reject(new Error("reframe runs per clip")) : runReframe(deps, ctx, clipId, state)),
  };
}

export { createReframeStage, MESSAGES, SAMPLE_FPS };
export type { ReframeDeps };
