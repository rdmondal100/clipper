import { ClipsSchema, ReframeSchema, TranscriptSchema } from "@shared/schemas";
import type { Preset, Project } from "@shared/schemas";
import { readJsonFile, writeTextAtomic } from "../project";
import type { Stage, StageContext } from "../stage";
import { writeAss } from "./ass";
import { buildPages, clipWords } from "./pages";

type CaptionsDeps = { presets: Preset[] };

const MESSAGES = {
  noTranscript: "The transcript is missing or damaged. Run transcribe again (--force transcribe).",
  noClips: "The clip list is missing or damaged. Run snap again (--force snap).",
  noClip: (id: string) => `Clip ${id} is not in the clip list. Run snap again (--force snap).`,
  noPresets: "None of this project's platforms are known. Check resources/presets.json.",
};

// one .ass serves every platform of the project, so it keeps clear of the largest safe zone
function captionMargins(project: Project, presets: Preset[]) {
  const chosen = presets.filter((preset) => project.settings.presets.includes(preset.id));
  if (chosen.length === 0) throw new Error(MESSAGES.noPresets);
  return {
    marginV: Math.max(...chosen.map((preset) => preset.captionSafe.bottom)),
    marginSide: Math.max(...chosen.map((preset) => preset.captionSafe.side)),
  };
}

async function runCaptions(deps: CaptionsDeps, ctx: StageContext, clipId: string) {
  const { dir, project, log } = ctx;
  const lang = project.language;
  const transcript = await readJsonFile(dir.transcript, TranscriptSchema, log);
  if (!transcript) throw new Error(MESSAGES.noTranscript);
  const clips = await readJsonFile(dir.clips, ClipsSchema, log);
  if (!clips) throw new Error(MESSAGES.noClips);
  const clip = clips.clips.find((item) => item.id === clipId);
  if (!clip) throw new Error(MESSAGES.noClip(clipId));

  const duration = clip.end - clip.start;
  const pages = buildPages(clipWords(transcript.words, clip.start, clip.end), lang, duration);
  // SPEC-080: in a split the bottom half is a face, so the captions sit on the seam
  const reframe = await readJsonFile(dir.reframe(clipId), ReframeSchema, log);
  const position = reframe?.layout === "split" ? "seam" : "bottom";
  log.debug(`Captions ${clipId}: ${pages.length} page(s), ${position}`);
  await writeTextAtomic(dir.captions(clipId), writeAss(pages, { lang, ...captionMargins(project, deps.presets), position }));
  ctx.progress(1);
  return { outputs: [dir.captions(clipId)] };
}

// SPEC-090 M1: static two-line caption pages per clip, as an .ass file for SPEC-100's libass burn-in
function createCaptionsStage(deps: CaptionsDeps): Stage {
  return {
    name: "captions",
    version: 2, // SPEC-080 seam position
    perClip: true,
    readsSource: false,
    settingsKey: (project) => ({
      language: project.language, // fonts, line length, sentence ends
      margins: captionMarginsOrNull(project, deps.presets),
    }),
    run: (ctx, clipId) => (clipId === undefined ? Promise.reject(new Error("captions runs per clip")) : runCaptions(deps, ctx, clipId)),
  };
}

// the hash must not throw; a missing preset fails in run() with a clear message instead
function captionMarginsOrNull(project: Project, presets: Preset[]) {
  try {
    return captionMargins(project, presets);
  } catch {
    return null;
  }
}

export { captionMargins, createCaptionsStage, MESSAGES };
export type { CaptionsDeps };
