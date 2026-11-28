import type { Preset } from "@shared/schemas";
import type { StructuredAI, Transcriber } from "../ai/types";
import type { Bins } from "../media";
import { createCaptionsStage } from "./captions";
import { createHighlightsStage } from "./highlights";
import { createIngestStage } from "./ingest";
import type { Logger } from "./log";
import { createRunner } from "./runner";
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
  ai?: StructuredAI; // SPEC-110, required from SPEC-060 on
  transcriber: Transcriber; // SPEC-040, built from settings with createTranscriber (SPEC-110)
  log: Logger;
};

// add each stage here when its spec is Done, in STAGE_ORDER:
// createReframeStage (M2, before captions)
function buildStages(deps: PipelineDeps): Stage[] {
  return [
    createIngestStage({ bins: deps.bins }),
    createTranscribeStage({ transcriber: deps.transcriber }),
    createSegmentStage(),
    createHighlightsStage({ ai: deps.ai }),
    createSnapStage(),
    createCaptionsStage({ presets: deps.presets }),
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
