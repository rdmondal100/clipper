import type { Job } from "@shared/types";
import { strings } from "./strings";

type StatusKind = "new" | "waiting" | "running" | "ready" | "failed" | "stopped";
type ProjectStatus = { kind: StatusKind; label: string; percent?: number };

// SPEC-140 R2: a project's status is its latest job's
function projectStatus(job: Job | undefined, clipCount: number): ProjectStatus {
  if (!job) return { kind: "new", label: strings.status.new };
  switch (job.status) {
    case "queued":
      return { kind: "waiting", label: strings.status.waiting };
    case "running": {
      const percent = Math.floor(job.overall * 100);
      return { kind: "running", label: strings.status.running(percent), percent };
    }
    case "done":
      return { kind: "ready", label: strings.status.ready(clipCount) };
    case "failed":
      return { kind: "failed", label: strings.status.failed };
    case "cancelled":
      return { kind: "stopped", label: strings.status.stopped };
  }
}

export { projectStatus };
export type { ProjectStatus, StatusKind };
