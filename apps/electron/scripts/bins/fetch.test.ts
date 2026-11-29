import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fetchBinaries, PINS, pickMtExe, UTF8_MANIFEST } from "./fetch";
import type { FetchDeps } from "./fetch";

// an in-memory disk: files map path → content; "hash" is the content itself
function fakeDeps(overrides: Partial<FetchDeps> & { remote?: Record<string, string> } = {}) {
  const files = new Map<string, string>();
  const calls: string[] = [];
  const remote = overrides.remote ?? Object.fromEntries(PINS.map((pin) => [pin.url, pin.sha256]));
  const deps: FetchDeps = {
    outDir: "OUT",
    cacheDir: "CACHE",
    exists: (path) => files.has(path),
    sha256: async (path) => files.get(path) ?? "",
    download: async (url, to) => (calls.push(`download ${url}`), void files.set(to, remote[url] ?? "")),
    extract: (archive, toDir) => void calls.push(`extract ${archive} ${toDir}`),
    copy: (from, to) => (calls.push(`copy ${to}`), void files.set(to, from)),
    writeText: (path, text) => void files.set(path, text),
    mkdir: () => {},
    run: (file, args) => (calls.push(`run ${file} ${args.join(" ")}`), { status: 0, stdout: "", stderr: "" }),
    mtExe: "mt.exe",
    log: () => {},
    ...overrides,
  };
  return { deps, files, calls };
}

describe("PINS (R5)", () => {
  it("pins every download to a SHA-256 and puts the four tools in the output folder", () => {
    for (const pin of PINS) expect(pin.sha256).toMatch(/^[0-9a-f]{64}$/);
    const outputs = PINS.flatMap((pin) => Object.values(pin.files));
    expect(new Set(outputs).size).toBe(outputs.length);
    expect(outputs).toEqual(expect.arrayContaining(["ffmpeg.exe", "ffprobe.exe", "whisper-cli.exe", "yt-dlp.exe", "ggml-cpu-x64.dll"]));
  });

  // ADR-0006: shipped binaries are LGPL
  it("ships the LGPL ffmpeg build, not a GPL one", () => {
    const ffmpeg = PINS.find((pin) => pin.name === "ffmpeg");
    expect(ffmpeg?.url).toContain("-lgpl-");
    expect(ffmpeg?.url).not.toMatch(/-gpl-|shared/);
  });
});

describe("fetchBinaries", () => {
  it("downloads, extracts, copies and patches whisper-cli with mt.exe", async () => {
    const { deps, calls } = fakeDeps();
    await fetchBinaries(deps);
    expect(calls.filter((call) => call.startsWith("download"))).toHaveLength(PINS.length);
    expect(calls).toContain(`copy ${join("OUT", "ffmpeg.exe")}`);
    expect(calls).toContain(`copy ${join("OUT", "yt-dlp.exe")}`);
    const patch = calls.find((call) => call.startsWith("run mt.exe"));
    expect(patch).toContain(`-outputresource:${join("OUT", "whisper-cli.exe")};#1`);
    expect(calls.indexOf(patch!)).toBeGreaterThan(calls.indexOf(`copy ${join("OUT", "whisper-cli.exe")}`));
  });

  it("stops before copying anything when a download's hash is wrong", async () => {
    const { deps, calls } = fakeDeps({ remote: { [PINS[0]!.url]: "tampered" } });
    await expect(fetchBinaries(deps)).rejects.toThrow(/ffmpeg: SHA-256 mismatch/);
    expect(calls.some((call) => call.startsWith("copy"))).toBe(false);
  });

  it("reuses a cached download whose hash still matches", async () => {
    const { deps, files, calls } = fakeDeps();
    for (const pin of PINS) files.set(join("CACHE", pin.url.slice(pin.url.lastIndexOf("/") + 1)), pin.sha256);
    await fetchBinaries(deps);
    expect(calls.some((call) => call.startsWith("download"))).toBe(false);
  });

  it("fails with a hint when the Windows SDK's mt.exe is missing", async () => {
    const { deps } = fakeDeps({ mtExe: undefined });
    await expect(fetchBinaries(deps)).rejects.toThrow(/Windows SDK/);
  });
});

describe("whisper-cli manifest (SPEC-040 R11)", () => {
  it("sets the UTF-8 code page and keeps asInvoker", () => {
    expect(UTF8_MANIFEST).toContain(">UTF-8</activeCodePage>");
    expect(UTF8_MANIFEST).toContain('level="asInvoker"');
  });

  it("picks the newest Windows SDK that has an x64 mt.exe", () => {
    const sdk = "C:\\Kits\\bin";
    const has = new Set([join(sdk, "10.0.9600.0", "x64", "mt.exe"), join(sdk, "10.0.22621.0", "x64", "mt.exe")]);
    expect(pickMtExe(sdk, ["10.0.9600.0", "10.0.22621.0", "10.0.26100.0", "x64"], (path) => has.has(path))).toBe(
      join(sdk, "10.0.22621.0", "x64", "mt.exe"),
    );
    expect(pickMtExe(sdk, [], () => true)).toBeUndefined();
  });
});
