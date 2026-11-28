import { CandidatesSchema, ClipsSchema, LoudnessSchema, SegmentsSchema, TranscriptSchema } from "@shared/schemas";
import type { DetectCuts } from "../../media/scenes";
import { readJsonFile, writeJsonAtomic } from "../project";
import type { Stage, StageContext } from "../stage";
import { applySceneCuts, cutWindows } from "./cuts";
import { findPauses, MID_THOUGHT_FLAG, snapClips } from "./snap";

type SnapDeps = { detectCuts?: DetectCuts }; // R6: absent → no scene-cut nudging

const MESSAGES = {
  noTranscript: "The transcript is missing or damaged. Run transcribe again (--force transcribe).",
  noSegments: "The segments are missing or damaged. Run segment again (--force segment).",
  noCandidates: "The highlights are missing or damaged. Run highlights again (--force highlights).",
  noLoudness: "The ingest results are missing or damaged. Run ingest again (--force ingest).",
  dropped: (id: string, minSec: number, maxSec: number) =>
    `Clip ${id} was dropped: it can't be made between ${minSec} and ${maxSec} seconds long at sentence boundaries`,
  noClips: "No clips are left after fitting them to the length limits",
};

async function runSnap(deps: SnapDeps, ctx: StageContext) {
  const { dir, project, log } = ctx;
  const { minSec, maxSec } = project.settings;
  const transcript = await readJsonFile(dir.transcript, TranscriptSchema, log);
  if (!transcript) throw new Error(MESSAGES.noTranscript);
  const segments = await readJsonFile(dir.segments, SegmentsSchema, log);
  if (!segments) throw new Error(MESSAGES.noSegments);
  const candidates = await readJsonFile(dir.candidates, CandidatesSchema, log);
  if (!candidates) throw new Error(MESSAGES.noCandidates);
  const loudness = await readJsonFile(dir.loudness, LoudnessSchema, log);
  if (!loudness) throw new Error(MESSAGES.noLoudness);

  const { clips: snapped, dropped } = snapClips(candidates.candidates, {
    words: transcript.words,
    segments: segments.segments,
    pauses: findPauses(loudness.dbfs, loudness.windowSec),
    durationSec: transcript.durationSec,
    lang: project.language,
    minSec,
    maxSec,
  });
  // R6/R6b: nudge edges off one-frame flashes of another shot, never into a word (R6c)
  const clips = [];
  let nudged = 0;
  for (const clip of snapped) {
    if (!deps.detectCuts) {
      clips.push(clip);
      continue;
    }
    const cuts: number[] = [];
    for (const window of cutWindows(clip, transcript.durationSec)) cuts.push(...(await deps.detectCuts({ video: dir.proxy, ...window, signal: ctx.signal })));
    const first = segments.segments.find((segment) => segment.id === clip.firstSegment);
    const last = segments.segments.find((segment) => segment.id === clip.lastSegment);
    const firstWordStart = transcript.words[first?.firstWord ?? -1]?.s ?? clip.start;
    const lastWordEnd = transcript.words[last?.lastWord ?? -1]?.e ?? clip.end;
    const edges = applySceneCuts(clip, cuts, { firstWordStart, lastWordEnd, minSec });
    if (edges.start !== clip.start || edges.end !== clip.end) nudged += 1;
    clips.push({ ...clip, ...edges });
  }
  if (nudged > 0) log.info(`Snap: moved ${nudged} clip edge(s) onto scene cuts`);
  for (const id of dropped) log.warn(MESSAGES.dropped(id, minSec, maxSec));
  if (clips.length === 0 && candidates.candidates.length > 0) log.warn(MESSAGES.noClips);
  const midThought = clips.filter((clip) => clip.flags.includes(MID_THOUGHT_FLAG)).length;
  log.info(`Snap: ${clips.length} clip(s) from ${candidates.candidates.length} candidate(s), ${midThought} start mid-thought`);

  await writeJsonAtomic(dir.clips, ClipsSchema.parse({ schemaVersion: 1, clips }));
  ctx.progress(1);
  return { outputs: [dir.clips] };
}

// SPEC-070: clip edges at sentence starts and pauses, inside the length limits
function createSnapStage(deps: SnapDeps = {}): Stage {
  return {
    name: "snap",
    version: 2, // SPEC-070 M2: scene cuts
    perClip: false,
    readsSource: false,
    settingsKey: (project) => ({
      language: project.language, // continuation words (R5)
      minSec: project.settings.minSec,
      maxSec: project.settings.maxSec,
      sceneCuts: deps.detectCuts !== undefined, // R6
    }),
    run: (ctx) => runSnap(deps, ctx),
  };
}

export { createSnapStage, MESSAGES };
export type { SnapDeps };
