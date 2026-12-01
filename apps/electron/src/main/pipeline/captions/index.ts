import { captionAnchor } from "@shared/facecam";
import { ClipsSchema, ReframeSchema, TranscriptSchema } from "@shared/schemas";
import type { CaptionStylesFile, Preset, Project } from "@shared/schemas";
import { editedDuration } from "@shared/timeMap";
import { applyEdits, readEdits, readJsonFile, writeTextAtomic } from "../project";
import type { Stage, StageContext } from "../stage";
import { writeAss } from "./ass";
import { buildPages, effectiveWords } from "./pages";
import { BUILT_IN_CAPTION_STYLES, resolveCaptionStyle } from "./styles";

type CaptionsDeps = { presets: Preset[]; captionStyles?: CaptionStylesFile }; // R8: absent → the M1 look

const MESSAGES = {
  noTranscript: "The transcript is missing or damaged. Run transcribe again (--force transcribe).",
  noClips: "The clip list is missing or damaged. Run snap again (--force snap).",
  noClip: (id: string) => `Clip ${id} is not in the clip list. Run snap again (--force snap).`,
  noPresets: "None of this project's platforms are known. Check resources/presets.json.",
  unknownStyle: (id: string, fallback: string) => `The caption style "${id}" no longer exists, so captions use "${fallback}".`,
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

async function runCaptions(deps: CaptionsDeps, ctx: StageContext, clipId: string, state: { warned: boolean }) {
  const { dir, project, log } = ctx;
  const lang = project.language;
  const transcript = await readJsonFile(dir.transcript, TranscriptSchema, log);
  if (!transcript) throw new Error(MESSAGES.noTranscript);
  const clips = await readJsonFile(dir.clips, ClipsSchema, log);
  if (!clips) throw new Error(MESSAGES.noClips);
  const listed = clips.clips.find((item) => item.id === clipId);
  const clip = listed && applyEdits(listed, await readEdits(dir, clipId, log)); // SPEC-150: the user's edits win
  if (!clip) throw new Error(MESSAGES.noClip(clipId));

  const duration = clip.edits ? editedDuration(clip.edits.main) : clip.end - clip.start;
  // R1 / SPEC-150 R3 / SPEC-210 R4: edited caption words replace the transcript's, on edited time
  const words = effectiveWords(clip, transcript.words);
  const pages = buildPages(words, lang, duration);
  // SPEC-080 / SPEC-085 R7: captions keep off the split's faces and the webcam panel or bubble
  const reframe = await readJsonFile(dir.reframe(clipId), ReframeSchema, log);
  const margins = captionMargins(project, deps.presets);
  const position = captionAnchor(reframe?.layout, reframe?.placement, { width: 1080, height: 1920, safeBottom: margins.marginV });
  // R9: an unknown style id (e.g. a preset removed from the file) warns once and uses the default
  const chosen = clip.edits?.captionStyle ?? project.settings.captionStyle; // SPEC-150: a per-clip style wins
  const { style, known } = resolveCaptionStyle(deps.captionStyles ?? BUILT_IN_CAPTION_STYLES, chosen);
  if (!known && !state.warned) log.warn(MESSAGES.unknownStyle(chosen ?? "", style.label));
  state.warned ||= !known;
  log.debug(`Captions ${clipId}: ${pages.length} page(s), ${position.position}`);
  await writeTextAtomic(dir.captions(clipId), writeAss(pages, { lang, ...margins, position, style }));
  ctx.progress(1);
  return { outputs: [dir.captions(clipId)] };
}

// SPEC-090: two-line caption pages per clip in a style preset with the word highlight, as an .ass
// file for SPEC-100's libass burn-in
function createCaptionsStage(deps: CaptionsDeps): Stage {
  const state = { warned: false };
  return {
    name: "captions",
    version: 3, // SPEC-090 M2: styles and word highlight
    perClip: true,
    readsSource: false,
    settingsKey: (project) => ({
      language: project.language, // fonts, line length, sentence ends
      margins: captionMarginsOrNull(project, deps.presets),
      style: resolveCaptionStyle(deps.captionStyles ?? BUILT_IN_CAPTION_STYLES, project.settings.captionStyle).style, // R9
    }),
    run: (ctx, clipId) => (clipId === undefined ? Promise.reject(new Error("captions runs per clip")) : runCaptions(deps, ctx, clipId, state)),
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
