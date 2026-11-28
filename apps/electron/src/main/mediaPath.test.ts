import { join, resolve } from "node:path";
import { mediaUrl } from "@shared/media";
import { describe, expect, it } from "vitest";
import { contentType, parseRange, resolveMediaPath, resolveProjectFile } from "./mediaPath";

const DIR = resolve("C:/Projects/20261128-201500-abc123");
const lookup = (id: string) => (id === "p1" ? DIR : undefined);

describe("resolveMediaPath (SPEC-130 R5)", () => {
  it("serves files inside a known project, including Unicode names", () => {
    expect(resolveMediaPath(mediaUrl("p1", "exports/c01_youtube-shorts.jpg"), lookup)).toBe(join(DIR, "exports", "c01_youtube-shorts.jpg"));
    expect(resolveMediaPath(mediaUrl("p1", "exports/ভিডিও clip.mp4"), lookup)).toBe(join(DIR, "exports", "ভিডিও clip.mp4"));
  });

  it.each([
    ["parent segments", "media://project/p1/exports/../../secret.txt"],
    ["encoded parent segments", "media://project/p1/exports/%2e%2e/%2e%2e/secret.txt"],
    ["an encoded slash", "media://project/p1/exports%2F..%2F..%2Fsecret.txt"],
    ["an encoded backslash", "media://project/p1/..%5Csecret.txt"],
    ["an absolute path", "media://project/p1/%2FWindows%2Fwin.ini"],
    ["a drive letter", "media://project/p1/C%3A%2FWindows%2Fwin.ini"],
    ["an unknown project", "media://project/p2/exports/a.jpg"],
    ["another host", "media://fonts/p1/a.ttf"],
    ["the folder itself", "media://project/p1/"],
    ["a malformed escape", "media://project/p1/%E0%A4%A.jpg"],
  ])("refuses %s", (_, url) => {
    expect(resolveMediaPath(url, lookup)).toBeUndefined();
  });
});

describe("resolveProjectFile", () => {
  it("accepts project-relative names and refuses escapes", () => {
    expect(resolveProjectFile(DIR, "exports/c01.mp4")).toBe(join(DIR, "exports", "c01.mp4"));
    for (const bad of ["../x", "exports/../../x", "C:/x", "/x", "exports\\..\\x", "", "exports//x", "./x"]) {
      expect(resolveProjectFile(DIR, bad), bad).toBeUndefined();
    }
  });
});

describe("parseRange (SPEC-130 R6)", () => {
  it("handles the three forms and clamps the end", () => {
    expect(parseRange("bytes=0-99", 1000)).toEqual({ start: 0, end: 99 });
    expect(parseRange("bytes=900-", 1000)).toEqual({ start: 900, end: 999 });
    expect(parseRange("bytes=-100", 1000)).toEqual({ start: 900, end: 999 });
    expect(parseRange("bytes=500-5000", 1000)).toEqual({ start: 500, end: 999 });
    expect(parseRange("bytes=-5000", 1000)).toEqual({ start: 0, end: 999 });
    expect(parseRange(null, 1000)).toBeUndefined();
  });

  it("rejects out-of-range and malformed ranges", () => {
    for (const bad of ["bytes=1000-", "bytes=5-2", "bytes=-0", "bytes=-", "items=0-1", "bytes=0-1,5-6"]) {
      expect(parseRange(bad, 1000), bad).toBe("invalid");
    }
  });
});

describe("contentType", () => {
  it("knows the files the UI loads", () => {
    expect(contentType("a/b.MP4")).toBe("video/mp4");
    expect(contentType("a/b.jpg")).toBe("image/jpeg");
    expect(contentType("a/b.bin")).toBe("application/octet-stream");
  });
});
