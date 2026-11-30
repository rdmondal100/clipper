import { INVOKE_CHANNELS } from "@shared/channels";
import { describe, expect, it } from "vitest";
import { parseRequest, REQUEST_SCHEMAS } from "./ipcSchemas";

describe("IPC request schemas (SPEC-130 R1)", () => {
  it("has a schema entry for every channel the preload forwards", () => {
    expect(Object.keys(REQUEST_SCHEMAS).sort()).toEqual(Object.keys(INVOKE_CHANNELS).sort());
  });

  it("accepts good requests", () => {
    expect(parseRequest("job:preflight", { language: "bn" })).toEqual({ ok: true, request: { language: "bn" } });
    expect(parseRequest("project:list", undefined)).toEqual({ ok: true, request: undefined });
    const settings = { clipCount: 5, minSec: 20, maxSec: 60, presets: ["tiktok"] };
    expect(parseRequest("project:create", { sourcePath: "D:/ভিডিও.mp4", language: "hi", settings })).toMatchObject({ ok: true });
    expect(parseRequest("project:create", { importId: "imp-1", language: "bn", settings })).toMatchObject({ ok: true }); // SPEC-190
    expect(parseRequest("import:start", { url: "https://www.youtube.com/watch?v=abc", rightsConfirmed: true })).toMatchObject({ ok: true });
  });

  it.each([
    ["job:preflight", { language: "fr" }],
    ["project:create", { sourcePath: "D:/a.mp4", language: "en", settings: { clipCount: 99, minSec: 20, maxSec: 60, presets: ["tiktok"] } }],
    ["project:get", { id: "" }],
    ["settings:update", { defaults: { presets: [], clipCount: 5, minSec: 20, maxSec: 60 } }],
    ["job:start", "p1"],
    // SPEC-190 R1: the rights box must be ticked; R6: web links only
    ["import:start", { url: "https://www.youtube.com/watch?v=abc" }],
    ["import:start", { url: "https://www.youtube.com/watch?v=abc", rightsConfirmed: false }],
    ["import:start", { url: "file:///C:/Windows/win.ini", rightsConfirmed: true }],
    ["import:start", { url: "--exec=calc", rightsConfirmed: true }],
    ["project:create", { language: "en", settings: { clipCount: 5, minSec: 20, maxSec: 60, presets: ["tiktok"] } }],
  ] as const)("rejects bad input for %s with a message", (channel, request) => {
    const parsed = parseRequest(channel, request);
    expect(parsed.ok).toBe(false);
    expect(parsed.ok ? "" : parsed.message).toMatch(new RegExp(`^Invalid request for ${channel}`));
  });

  it("never echoes a key back in the error", () => {
    const parsed = parseRequest("provider:set-key", { providerId: "", key: "sk-very-secret" });
    expect(parsed.ok ? "" : parsed.message).not.toContain("sk-very-secret");
  });
});
