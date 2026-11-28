// SPEC-150: the user's edits to a clip, kept apart from clips.json (snap rewrites that), and the
// "effective" clip that per-clip stages and the runner's hashes see.
import { rm } from "node:fs/promises";
import { ClipEditsSchema, ClipsSchema } from "@shared/schemas";
import type { Clip, ClipEdits } from "@shared/schemas";
import type { Logger } from "../log";
import { readJsonFile, writeJsonAtomic } from "./files";
import type { ProjectPaths } from "./paths";

type EffectiveClip = Clip & { edits?: ClipEdits };

async function readEdits(paths: ProjectPaths, clipId: string, log: Logger) {
  return readJsonFile(paths.edits(clipId), ClipEditsSchema, log);
}

async function writeEdits(paths: ProjectPaths, clipId: string, edits: ClipEdits) {
  await writeJsonAtomic(paths.edits(clipId), ClipEditsSchema.parse(edits));
}

// R7: back to the pipeline's version
async function clearEdits(paths: ProjectPaths, clipId: string) {
  await rm(paths.edits(clipId), { force: true });
}

// the edges an edit moves; everything else stays in `edits` for the stages that use it
function applyEdits(clip: Clip, edits: ClipEdits | undefined): EffectiveClip {
  if (!edits) return clip;
  return { ...clip, start: edits.start ?? clip.start, end: edits.end ?? clip.end, edits };
}

// one clip as the per-clip stages must see it; undefined when snap no longer lists it
async function readEffectiveClip(paths: ProjectPaths, clipId: string, log: Logger) {
  const file = await readJsonFile(paths.clips, ClipsSchema, log);
  const clip = file?.clips.find((item) => item.id === clipId);
  if (!clip) return undefined;
  return applyEdits(clip, await readEdits(paths, clipId, log));
}

export { applyEdits, clearEdits, readEdits, readEffectiveClip, writeEdits };
export type { EffectiveClip };
