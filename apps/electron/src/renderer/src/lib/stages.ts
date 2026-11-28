import type { StageName } from "@shared/schemas";
import type { Job } from "@shared/types";
import { strings } from "./strings";

type StageState = "done" | "running" | "waiting" | "failed";
type StageView = { name: StageName; label: string; state: StageState; note?: string };

// the stages a run goes through today; reframe joins in M2 (SPEC-080), between snap and captions
const SHOWN_STAGES: readonly StageName[] = ["ingest", "transcribe", "segment", "highlights", "snap", "captions", "render"];

function noteFor(job: Job) {
  if (job.note) return job.note;
  return job.clipId ? strings.clipNote(job.clipId) : undefined;
}

// SPEC-140 R8: everything before the job's current stage is done (cached stages included)
function stageList(job: Job | undefined): StageView[] {
  const view = (name: StageName, state: StageState, note?: string): StageView => ({ name, label: strings.stages[name], state, ...(note ? { note } : {}) });
  if (!job) return SHOWN_STAGES.map((name) => view(name, "waiting"));
  if (job.status === "done") return SHOWN_STAGES.map((name) => view(name, "done"));

  const at = job.status === "failed" ? (job.error?.stage ?? job.stage) : job.stage;
  const index = at ? SHOWN_STAGES.indexOf(at) : -1;
  return SHOWN_STAGES.map((name, position) => {
    if (index === -1 || position > index) return view(name, "waiting");
    if (position < index) return view(name, "done");
    if (job.status === "failed") return view(name, "failed");
    if (job.status === "running") return view(name, "running", noteFor(job));
    return view(name, "waiting"); // queued again or stopped at this stage
  });
}

export { SHOWN_STAGES, stageList };
export type { StageState, StageView };
