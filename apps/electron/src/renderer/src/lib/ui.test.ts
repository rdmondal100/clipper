import type { Job } from "@shared/types";
import { describe, expect, it } from "vitest";
import { etaText, formatDuration } from "./eta";
import { stageList } from "./stages";
import { projectStatus } from "./status";
import { strings } from "./strings";

function job(overrides: Partial<Job>): Job {
  return { id: "j1", projectId: "p1", kind: "full", status: "running", stageProgress: 0, overall: 0, warnings: [], createdAt: "2026-11-28T00:00:00.000Z", ...overrides };
}

describe("projectStatus (SPEC-140 R2)", () => {
  it.each<[Job | undefined, string]>([
    [undefined, "Not started"],
    [job({ status: "queued" }), "Waiting"],
    [job({ status: "running", overall: 0.428 }), "Making clips · 42%"],
    [job({ status: "done", overall: 1 }), "Ready · 5 clips"],
    [job({ status: "failed" }), "Failed"],
    [job({ status: "cancelled" }), "Stopped"],
  ])("%#: %s", (latest, label) => {
    expect(projectStatus(latest, 5).label).toBe(label);
  });

  it("says 1 clip, not 1 clips", () => {
    expect(projectStatus(job({ status: "done" }), 1).label).toBe("Ready · 1 clip");
  });
});

describe("stageList (SPEC-140 R8)", () => {
  const states = (latest: Job | undefined) => stageList(latest).map((stage) => `${stage.name}:${stage.state}`);

  it("waits everywhere before a job and is done everywhere after one", () => {
    expect(states(undefined).every((state) => state.endsWith(":waiting"))).toBe(true);
    expect(states(job({ status: "done" })).every((state) => state.endsWith(":done"))).toBe(true);
  });

  it("marks stages before the current one done, including cached ones the run skipped", () => {
    expect(states(job({ stage: "highlights" }))).toEqual([
      "ingest:done",
      "transcribe:done",
      "segment:done",
      "highlights:running",
      "snap:waiting",
      "captions:waiting",
      "render:waiting",
    ]);
  });

  it("shows the clip being worked on in per-clip stages", () => {
    const render = stageList(job({ stage: "render", clipId: "c02" })).find((stage) => stage.name === "render");
    expect(render).toMatchObject({ state: "running", note: "Clip c02" });
    expect(stageList(job({ stage: "transcribe", note: "chunk 2/4" }))[1]?.note).toBe("chunk 2/4");
  });

  it("marks the failed stage, and a stopped one as waiting", () => {
    expect(states(job({ status: "failed", stage: "transcribe", error: { stage: "highlights", message: "x", sourceMissing: false } }))[3]).toBe("highlights:failed");
    expect(states(job({ status: "cancelled", stage: "segment" })).slice(1, 3)).toEqual(["transcribe:done", "segment:waiting"]);
  });
});

describe("etaText (SPEC-140 R7)", () => {
  it("waits for 3% and 10 s", () => {
    expect(etaText(0.02, 60_000)).toBeUndefined();
    expect(etaText(0.5, 5_000)).toBeUndefined();
    expect(etaText(1, 60_000)).toBeUndefined();
  });

  it("extrapolates in whole minutes", () => {
    expect(etaText(0.25, 4 * 60_000)).toBe(strings.eta.minutes(12));
    expect(etaText(0.9, 60_000)).toBe(strings.eta.underMinute);
  });
});

describe("formatDuration", () => {
  it("writes m:ss and h:mm:ss", () => {
    expect(formatDuration(28.4)).toBe("0:28");
    expect(formatDuration(75)).toBe("1:15");
    expect(formatDuration(3725)).toBe("1:02:05");
  });
});
