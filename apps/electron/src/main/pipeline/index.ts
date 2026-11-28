import type { CaptionStylesFile, Preset } from "@shared/schemas";
import type { StructuredAI, Transcriber } from "../ai/types";
import type { Bins, DetectFaces } from "../media";
import type { DetectCuts } from "../media/scenes";
import { createFaceDetector } from "../media/faces";
import { createSceneDetector } from "../media/scenes";
import { createCaptionsStage } from "./captions";
import { createHighlightsStage } from "./highlights";
import { createIngestStage } from "./ingest";
import type { Logger } from "./log";
import { createRunner } from "./runner";
import { createReframeStage } from "./reframe";
import { createRenderStage } from "./render";
import { createSegmentStage } from "./segment";
import { createSnapStage } from "./snap";
import type { Stage } from "./stage";
import { createTranscribeStage } from "./transcribe";

// everything the pipeline needs from outside; main, the worker, the CLI and tests each supply their own
type PipelineDeps = {
  bins: Bins;
  fontsDir: string;
  modelsDir: string;
  presets: Preset[];
  captionStyles?: CaptionStylesFile; // SPEC-090 R8; absent → the M1 look
  ai?: StructuredAI; // SPEC-110, required from SPEC-060 on
  transcriber: Transcriber; // SPEC-040, built from settings with createTranscriber (SPEC-110)
  faceModel?: string; // SPEC-080: YuNet model path; absent → centred crops
  detectFaces?: DetectFaces; // tests inject a fake; otherwise built from faceModel
  detectCuts?: DetectCuts; // SPEC-070 R6; tests inject a fake; otherwise ffmpeg's scene score
  log: Logger;
};

// every stage, in STAGE_ORDER
function buildStages(deps: PipelineDeps): Stage[] {
  const detectFaces = deps.detectFaces ?? (deps.faceModel ? createFaceDetector({ ffmpeg: deps.bins.ffmpeg, modelPath: deps.faceModel }) : undefined);
  return [
    createIngestStage({ bins: deps.bins }),
    createTranscribeStage({ transcriber: deps.transcriber }),
    createSegmentStage(),
    createHighlightsStage({ ai: deps.ai }),
    createSnapStage({ detectCuts: deps.detectCuts ?? createSceneDetector(deps.bins.ffmpeg) }),
    createReframeStage({ ...(detectFaces ? { detectFaces } : {}), ...(deps.faceModel ? { modelPath: deps.faceModel } : {}) }),
    createCaptionsStage({ presets: deps.presets, ...(deps.captionStyles ? { captionStyles: deps.captionStyles } : {}) }),
    createRenderStage({ bins: deps.bins, fontsDir: deps.fontsDir, presets: deps.presets }),
  ];
}

function createPipeline(deps: PipelineDeps) {
  const stages = buildStages(deps);
  // the names let callers check up front what a run needs, e.g. the CLI's binary check (SPEC-160 R4)
  return { ...createRunner({ stages, log: deps.log }), stages: stages.map((stage) => stage.name) };
}

type Pipeline = ReturnType<typeof createPipeline>;

export { createPipeline };
export type { Pipeline, PipelineDeps };
