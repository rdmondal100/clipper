import { existsSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { LoudnessSchema, ManifestSchema, ProbeSchema } from "@shared/schemas";
import type { LanguageCode } from "@shared/languages";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runTool } from "../../media";
import type { Logger } from "../log";
import { silentLogger } from "../log";
import { createProject, readJsonFile } from "../project";
import type { ProjectPaths, Statfs } from "../project";
import { createRunner } from "../runner";
import { createIngestStage, diskFullMessage, MESSAGES } from ".";

const APP_DIR = join(import.meta.dirname, "..", "..", "..", "..");
const EXE = process.platform === "win32" ? ".exe" : "";
const BIN_DIR = process.env.CLIPPER_BIN_DIR ? resolve(process.env.CLIPPER_BIN_DIR) : join(APP_DIR, "resources", "bin", "win-x64");
const bins = { ffmpeg: join(BIN_DIR, `ffmpeg${EXE}`), ffprobe: join(BIN_DIR, `ffprobe${EXE}`) };
const HAVE_BINS = existsSync(bins.ffmpeg) && existsSync(bins.ffprobe);
const SETTINGS = { clipCount: 3, minSec: 20, maxSec: 60, presets: ["youtube-shorts" as const] };
// composition-exclusion letters (য়, क़) as in SPEC-010's tests: the path must reach ffmpeg byte for byte
const UNICODE_NAME = "ভিডিও য় আলোচনা और क़ चर्चा.mp4";

describe("diskFullMessage", () => {
  it("says how much space the video needs", () => {
    const space = { enough: false, freeBytes: 0.25 * 1024 ** 3, neededBytes: 1.5 * 1024 ** 3 };
    expect(diskFullMessage(space)).toBe("Not enough disk space: this video needs about 1.5 GB free on the projects drive (0.3 GB free now).");
    expect(diskFullMessage(undefined)).toBe("Not enough disk space.");
  });
});

describe.skipIf(!HAVE_BINS)("ingest with real ffmpeg (skipped when the binaries are missing)", () => {
  let root: string;
  let sources: string;

  async function ffmpeg(args: string[]) {
    const result = await runTool(bins.ffmpeg, ["-hide_banner", "-nostdin", "-v", "error", "-y", ...args]);
    if (result.exitCode !== 0) throw new Error(`test media: ${result.stderr}`);
  }

  async function ffprobeJson(path: string, args: string[]) {
    const result = await runTool(bins.ffprobe, ["-v", "error", "-of", "json", ...args, path]);
    return JSON.parse(result.stdout) as { streams?: Record<string, unknown>[]; packets?: Record<string, unknown>[] };
  }

  // test pattern + 440 Hz tone, small so a 61 s ingest takes well under a second
  async function makeVideo(name: string, options: { seconds: number; size?: string; rate?: string; audio?: boolean; filter?: string }) {
    const { seconds, size = "320x240", rate = "30000/1001", audio = true, filter = "" } = options;
    const sound = audio ? ["-f", "lavfi", "-i", "sine=frequency=440:sample_rate=44100"] : [];
    const encodeAudio = audio ? ["-c:a", "aac", "-shortest"] : [];
    const vfr = filter === "" ? [] : ["-fps_mode", "vfr"];
    await ffmpeg([
      "-f", "lavfi", "-i", `testsrc2=size=${size}:rate=${rate}${filter}`, ...sound, "-t", String(seconds), ...vfr,
      "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", ...encodeAudio, join(sources, name),
    ]);
    return join(sources, name);
  }

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "clipper-ingest-"));
    sources = join(root, "sources");
    await mkdir(sources);
    await Promise.all([
      makeVideo("talk.mp4", { seconds: 61 }),
      // 30 fps for the first half, 10 fps after: a variable frame rate source (R6)
      makeVideo("vfr.mp4", { seconds: 61, rate: "30", filter: ",select='lt(t\\,30)+not(mod(n\\,3))'" }),
      makeVideo("hd.mp4", { seconds: 61, size: "1280x720", rate: "30" }),
      makeVideo("silent.mp4", { seconds: 5, audio: false }),
      makeVideo("short.mp4", { seconds: 10 }),
      writeFile(join(sources, "notes.mp4"), "this is not a video"),
    ]);
    // a phone video: landscape pixels plus a display matrix that turns them upright
    await ffmpeg(["-display_rotation:v:0", "-90", "-i", join(sources, "talk.mp4"), "-c", "copy", join(sources, "portrait.mp4")]);
    await mkdir(join(sources, "মিডিয়া"));
    await copyFile(join(sources, "talk.mp4"), join(sources, "মিডিয়া", UNICODE_NAME));
  }, 120_000);

  afterAll(async () => {
    if (root) await rm(root, { recursive: true, force: true });
  });

  async function newProject(source: string, language: LanguageCode = "en") {
    const { paths } = await createProject({ root: join(root, "projects"), sourcePath: source, language, settings: SETTINGS });
    return paths;
  }

  async function ingest(source: string | ProjectPaths, options: { language?: LanguageCode; statfs?: Statfs; signal?: AbortSignal } = {}) {
    const paths = typeof source === "string" ? await newProject(source, options.language) : source;
    const warnings: string[] = [];
    const log: Logger = { ...silentLogger, warn: (message) => warnings.push(message) };
    const runner = createRunner({ stages: [createIngestStage({ bins, statfs: options.statfs })], log });
    const result = await runner.run(paths.dir, { signal: options.signal ?? new AbortController().signal });
    const manifest = await readJsonFile(paths.manifest, ManifestSchema, silentLogger);
    return { result, paths, warnings, manifest };
  }

  async function expectFourOutputs(paths: Awaited<ReturnType<typeof ingest>>["paths"]) {
    const probe = await readJsonFile(paths.probe, ProbeSchema, silentLogger);
    const loudness = await readJsonFile(paths.loudness, LoudnessSchema, silentLogger);
    expect(probe).toBeDefined();
    expect(loudness).toBeDefined();
    expect(existsSync(paths.audio)).toBe(true);
    expect(existsSync(paths.proxy)).toBe(true);
    return { probe: probe!, loudness: loudness! };
  }

  async function videoStream(path: string) {
    const { streams = [] } = await ffprobeJson(path, ["-select_streams", "v:0", "-show_entries", "stream=width,height"]);
    return streams[0] as { width: number; height: number };
  }

  it("writes probe.json, the 16 kHz WAV, the 480p proxy and loudness.json, each valid", async () => {
    const { result, paths, manifest } = await ingest(join(sources, "talk.mp4"));
    expect(result).toMatchObject({ ok: true, ran: [{ stage: "ingest" }] });
    const { probe, loudness } = await expectFourOutputs(paths);

    expect(probe).toMatchObject({
      video: { streamIndex: 0, width: 320, height: 240, codec: "h264", rotation: 0 },
      audio: { streamIndex: 1, codec: "aac", sampleRate: 44100, channels: 1 },
    });
    expect(probe.durationSec).toBeCloseTo(61, 0);
    expect(probe.video.fps).toBeCloseTo(29.97, 2);
    expect(manifest?.stages.ingest?.outputs).toEqual(["media/probe.json", "media/audio_16k.wav", "media/proxy_480p.mp4", "media/loudness.json"]);

    // ceil(duration / 0.5) values; lavfi's sine is 1/8 of full scale, so about -21 dBFS RMS
    expect(Math.abs(loudness.dbfs.length - Math.ceil(probe.durationSec / 0.5))).toBeLessThanOrEqual(1);
    expect(loudness.dbfs[10]).toBeCloseTo(20 * Math.log10(0.125 / Math.SQRT2), 0);
  }, 60_000);

  it("writes a 16 kHz mono s16le WAV", async () => {
    const { paths } = await ingest(join(sources, "talk.mp4"), { language: "bn" });
    const { streams = [] } = await ffprobeJson(paths.audio, ["-show_entries", "stream=codec_name,sample_rate,channels"]);
    expect(streams).toEqual([{ codec_name: "pcm_s16le", sample_rate: "16000", channels: 1 }]);
  }, 60_000);

  it("makes a 480 px tall proxy with audio and a keyframe at least every second", async () => {
    const { paths } = await ingest(join(sources, "talk.mp4"), { language: "hi" });
    const { streams = [] } = await ffprobeJson(paths.proxy, ["-show_entries", "stream=codec_type,width,height"]);
    expect(streams).toEqual([{ codec_type: "video", width: 640, height: 480 }, { codec_type: "audio" }]);

    const { packets = [] } = await ffprobeJson(paths.proxy, ["-select_streams", "v:0", "-show_entries", "packet=pts_time,flags"]);
    const keyframes = packets.filter((packet) => String(packet.flags).startsWith("K")).map((packet) => Number(packet.pts_time));
    const gaps = keyframes.slice(1).map((time, index) => time - (keyframes[index] ?? 0));
    expect(keyframes.length).toBeGreaterThan(55);
    expect(Math.max(...gaps)).toBeLessThanOrEqual(1);
  }, 60_000);

  it("converts a variable frame rate source to a constant frame rate proxy (R6)", async () => {
    const { result, paths } = await ingest(join(sources, "vfr.mp4"));
    expect(result.ok).toBe(true);
    const { packets = [] } = await ffprobeJson(paths.proxy, ["-select_streams", "v:0", "-show_entries", "packet=duration"]);
    const durations = new Set(packets.slice(0, -1).map((packet) => packet.duration));
    expect(durations.size).toBe(1);
  }, 60_000);

  it("reports a rotated phone video's displayed size and turns the proxy upright (R5)", async () => {
    const { result, paths } = await ingest(join(sources, "portrait.mp4"));
    expect(result.ok).toBe(true);
    const { probe } = await expectFourOutputs(paths);
    expect(probe.video).toMatchObject({ width: 240, height: 320, rotation: 270 });
    expect(await videoStream(paths.proxy)).toEqual({ width: 360, height: 480 });
  }, 60_000);

  it("reads a source path with Bangla and Hindi characters", async () => {
    const { result, paths } = await ingest(join(sources, "মিডিয়া", UNICODE_NAME), { language: "bn" });
    expect(result.ok).toBe(true);
    await expectFourOutputs(paths);
  }, 60_000);

  it.each([
    ["silent.mp4", MESSAGES.noAudio],
    ["short.mp4", MESSAGES.tooShort],
    ["notes.mp4", MESSAGES.unreadable],
  ])("rejects %s with a clear message and records nothing", async (name, message) => {
    const { result, paths, manifest } = await ingest(join(sources, name));
    expect(result).toMatchObject({ ok: false, stage: "ingest", message });
    expect(manifest?.stages).toEqual({});
    expect(existsSync(paths.probe)).toBe(false);
  }, 60_000);

  it("warns but goes on when the projects drive looks too small (SPEC-010 R9)", async () => {
    const statfs: Statfs = async () => ({ bavail: 1, bsize: 4096 });
    const { result, warnings } = await ingest(join(sources, "talk.mp4"), { statfs });
    expect(result.ok).toBe(true);
    expect(warnings.some((warning) => warning.startsWith("Low disk space"))).toBe(true);
  }, 60_000);

  it("on cancel kills ffmpeg within 2 s and records no outputs (R8)", async () => {
    const paths = await newProject(join(sources, "hd.mp4"));
    const controller = new AbortController();
    const running = ingest(paths, { signal: controller.signal });
    // ffmpeg is running once it has created its .tmp outputs
    for (let tries = 0; tries < 2000 && !existsSync(`${paths.audio}.tmp`); tries += 1) await sleep(5);
    const abortedAt = Date.now();
    controller.abort();
    const { result, manifest } = await running;
    expect(Date.now() - abortedAt).toBeLessThan(2000);
    expect(result).toMatchObject({ ok: false, cancelled: true });
    expect(manifest?.stages).toEqual({});
    expect(await readdir(join(paths.dir, "media"))).toEqual([]);
  }, 60_000);

  describe.each(["bn", "en", "hi"] as const)("fixture %s", (language) => {
    const fixture = join(APP_DIR, "fixtures", language, "short.mp4");
    it.skipIf(!existsSync(fixture))(`ingests fixtures/${language}/short.mp4`, async () => {
      const { result, paths } = await ingest(fixture, { language });
      expect(result.ok).toBe(true);
      const { probe, loudness } = await expectFourOutputs(paths);
      expect(Math.abs(loudness.dbfs.length - Math.ceil(probe.durationSec / 0.5))).toBeLessThanOrEqual(1);
      expect((await videoStream(paths.proxy)).height).toBe(480);
    }, 300_000);
  });
});
