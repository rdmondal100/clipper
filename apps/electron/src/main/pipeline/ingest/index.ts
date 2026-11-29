import { rm } from "node:fs/promises";
import { LoudnessSchema, ProbeSchema } from "@shared/schemas";
import type { Bins } from "../../media";
import { probeMedia, runFfmpeg } from "../../media";
import { checkFreeSpace, errorCode, replaceFile, sourceFilePath, writeJsonAtomic } from "../project";
import type { SpaceCheck, Statfs } from "../project";
import { chooseProxyEncoder } from "../render/encoders";
import type { ProxyEncoder } from "../render/encoders";
import type { Stage, StageContext } from "../stage";
import { ingestArgs } from "./args";
import { computeLoudness, fitLength, WINDOW_SEC } from "./loudness";

type IngestDeps = {
  bins: Pick<Bins, "ffmpeg" | "ffprobe">;
  statfs?: Statfs; // tests fake a nearly full drive
  chooseProxyEncoder?: (ffmpeg: string, signal: AbortSignal) => Promise<ProxyEncoder | undefined>; // tests pin one
};

const MIN_DURATION_SEC = 60;
const LONG_DURATION_SEC = 6 * 3600;
const DECODE_SHARE = 0.95; // of the stage's progress; the loudness pass is the rest

// what the user sees when ingest stops (SPEC-030 Errors)
const MESSAGES = {
  unreadable: "Can't read this video. Try converting it to MP4.",
  noAudio: "This video has no sound, so there is nothing to transcribe",
  noEncoder: "This copy of ffmpeg can't encode H.264 video (it needs libx264 or OpenH264). Reinstall Clipper.",
  tooShort: "This video is shorter than 1 minute. Clipper needs at least 60 seconds to find clips in.",
};

function gib(bytes: number) {
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
}

function diskFullMessage(space: SpaceCheck | undefined) {
  if (!space) return "Not enough disk space.";
  return `Not enough disk space: this video needs about ${gib(space.neededBytes)} free on the projects drive (${gib(space.freeBytes)} free now).`;
}

// the last few stderr lines say why ffmpeg stopped; the job log redacts paths (SPEC-020 R9)
function lastLines(text: string) {
  return text.trim().split(/\r?\n/).slice(-3).join(" | ");
}

async function runIngest(deps: IngestDeps, ctx: StageContext) {
  const { dir, project, signal, log } = ctx;
  const probed = await probeMedia(deps.bins.ffprobe, sourceFilePath(dir, project), { signal });
  if (!probed.ok) {
    if (probed.detail) log.debug(`ffprobe: ${probed.detail}`);
    throw new Error(probed.reason === "noAudio" ? MESSAGES.noAudio : MESSAGES.unreadable);
  }

  const { info, frameRate } = probed;
  // R2
  if (info.durationSec < MIN_DURATION_SEC) throw new Error(MESSAGES.tooShort);
  if (info.durationSec > LONG_DURATION_SEC) log.warn("This video is longer than 6 hours. Processing will take a long time.");

  // statfs can fail on network drives; the check is advice, so it never stops ingest
  const space = () => checkFreeSpace(dir.dir, info.durationSec, { statfs: deps.statfs }).catch(() => undefined);
  const before = await space();
  // SPEC-010 R9: the CLI can still be cancelled; the app asks first (SPEC-140)
  if (before && !before.enough) {
    log.warn(`Low disk space: this video needs about ${gib(before.neededBytes)} free on the projects drive (${gib(before.freeBytes)} free now).`);
  }

  const probe = ProbeSchema.parse({ schemaVersion: 1, ...info, sizeBytes: project.source.sizeBytes });
  const audioTmp = `${dir.audio}.tmp`;
  const proxyTmp = `${dir.proxy}.tmp`;
  const proxyEncoder = await (deps.chooseProxyEncoder ?? chooseProxyEncoder)(deps.bins.ffmpeg, signal);
  if (!proxyEncoder) throw new Error(MESSAGES.noEncoder);
  try {
    const decoded = await runFfmpeg(
      deps.bins.ffmpeg,
      ingestArgs({
        source: sourceFilePath(dir, project),
        audioOut: audioTmp,
        proxyOut: proxyTmp,
        videoStream: probe.video.streamIndex,
        audioStream: probe.audio.streamIndex,
        frameRate,
        audioChannels: probe.audio.channels,
        proxyEncoder,
      }),
      { signal, durationSec: probe.durationSec, onProgress: (fraction) => ctx.progress(fraction * DECODE_SHARE) },
    );
    if (!decoded.ok) {
      await Promise.all([rm(audioTmp, { force: true }), rm(proxyTmp, { force: true })]); // free the space before measuring it
      log.warn(`ffmpeg stopped with exit code ${decoded.exitCode}: ${lastLines(decoded.stderr)}`);
      throw new Error(decoded.diskFull ? diskFullMessage(await space()) : MESSAGES.unreadable);
    }
    await replaceFile(audioTmp, dir.audio);
    await replaceFile(proxyTmp, dir.proxy);

    const dbfs = await computeLoudness(dir.audio, {
      signal,
      onProgress: (fraction) => ctx.progress(DECODE_SHARE + fraction * (1 - DECODE_SHARE)),
    });
    const windows = Math.ceil(probe.durationSec / WINDOW_SEC);
    await writeJsonAtomic(dir.loudness, LoudnessSchema.parse({ schemaVersion: 1, windowSec: WINDOW_SEC, dbfs: fitLength(dbfs, windows) }));
    await writeJsonAtomic(dir.probe, probe);
  } catch (error) {
    if (errorCode(error) === "ENOSPC") throw new Error(diskFullMessage(await space()));
    throw error;
  }
  return { outputs: [dir.probe, dir.audio, dir.proxy, dir.loudness] };
}

// SPEC-030: probe, 16 kHz WAV, 480p proxy and loudness curve from one read of the source
function createIngestStage(deps: IngestDeps): Stage {
  return {
    name: "ingest",
    version: 2, // proxy audio gaps filled (A/V sync)
    perClip: false,
    readsSource: true,
    settingsKey: () => null, // only the source matters, and it is already ingest's input (SPEC-020 R2)
    run: (ctx) => runIngest(deps, ctx),
  };
}

export { createIngestStage, diskFullMessage, MESSAGES };
export type { IngestDeps };
