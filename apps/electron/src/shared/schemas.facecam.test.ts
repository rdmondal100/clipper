import { describe, expect, it } from "vitest";
import { FacecamSettingSchema, ProjectSchema, ReframeSchema, StoredClipEditsSchema } from "./schemas";

const PROJECT = {
  schemaVersion: 1,
  id: "20261130-101500-abc123",
  name: "Stream",
  createdAt: "2026-11-30T10:15:00.000Z",
  language: "en",
  source: { path: "C:/videos/stream.mp4", sizeBytes: 1, mtimeMs: 1, copied: false },
  settings: { clipCount: 5, minSec: 20, maxSec: 60, presets: ["youtube-shorts"] },
};

describe("SPEC-085 schemas", () => {
  it("still reads projects, edits and reframe files written before SPEC-085", () => {
    expect(ProjectSchema.safeParse(PROJECT).success).toBe(true);
    expect(StoredClipEditsSchema.safeParse({ schemaVersion: 1, layout: "facecam", updatedAt: "2026-11-30T10:15:00.000Z" }).success).toBe(true);
    const reframe = { schemaVersion: 1, layout: "facecam", sourceWidth: 1920, sourceHeight: 1080, crops: [] };
    expect(ReframeSchema.parse(reframe).placement).toBeUndefined();
  });

  it("reads a gaming project with a placement and a marked box", () => {
    const settings = { ...PROJECT.settings, contentType: "gaming", facecam: { placement: "bottom-left", box: { x: 0.7, y: 0.6, w: 0.25, h: 0.3 } } };
    expect(ProjectSchema.safeParse({ ...PROJECT, settings }).success).toBe(true);
    expect(ReframeSchema.safeParse({ schemaVersion: 1, layout: "gameplay", sourceWidth: 1920, sourceHeight: 1080, crops: [] }).success).toBe(true);
  });

  it("refuses a box outside the frame or an unknown placement", () => {
    expect(FacecamSettingSchema.safeParse({ placement: "top", box: { x: 0.8, y: 0.1, w: 0.3, h: 0.2 } }).success).toBe(false);
    expect(FacecamSettingSchema.safeParse({ placement: "top", box: { x: -0.1, y: 0.1, w: 0.3, h: 0.2 } }).success).toBe(false);
    expect(FacecamSettingSchema.safeParse({ placement: "middle" }).success).toBe(false);
    expect(FacecamSettingSchema.safeParse({ placement: "none" }).success).toBe(true);
  });
});
