// SPEC-150 / SPEC-210: the user's edits to a clip, kept apart from clips.json (snap rewrites that),
// the "effective" clip that per-clip stages and the runner's hashes see, and undo/redo history.
import { rm } from "node:fs/promises";
import { EditHistorySchema, StoredClipEditsSchema } from "@shared/schemas";
import { ClipsSchema } from "@shared/schemas";
import type { Clip, ClipEdits, EditHistory, StoredClipEdits, Word } from "@shared/schemas";
import { wordsToEdited } from "@shared/timeMap";
import type { Logger } from "../log";
import { readJsonFile, writeJsonAtomic } from "./files";
import type { ProjectPaths } from "./paths";

// words: the edited caption words on clip (edited) time, when the user edited them
type EffectiveClip = Clip & { edits?: ClipEdits; words?: Word[] };

const HISTORY_CAP = 200; // R5
const COALESCE_MS = 1000; // saves this close together (typing, dragging) are one undo step

const ROUND = (value: number) => Math.round(value * 1000) / 1000;

function historyPath(paths: ProjectPaths, clipId: string) {
  return paths.edits(clipId).replace(/\.json$/, ".history.json");
}

// R1: a v1 file as v2; v1 words were on clip time from the (trimmed) start, v2 keeps them on source time
function migrateEdits(stored: StoredClipEdits, clip: Clip): ClipEdits {
  if (stored.schemaVersion === 2) return stored;
  const { schemaVersion: _v, start, end, words, ...rest } = stored;
  const from = start ?? clip.start;
  return {
    ...rest,
    schemaVersion: 2,
    main: [{ id: "s1", srcStart: from, srcEnd: end ?? clip.end }],
    ...(words ? { words: words.map((word) => ({ ...word, s: ROUND(word.s + from), e: ROUND(word.e + from) })) } : {}),
  };
}

// as stored (either version); callers migrate with the listed clip (R1: reading never rewrites)
async function readEdits(paths: ProjectPaths, clipId: string, log: Logger): Promise<StoredClipEdits | undefined> {
  return readJsonFile(paths.edits(clipId), StoredClipEditsSchema, log);
}

async function writeEdits(paths: ProjectPaths, clipId: string, edits: StoredClipEdits) {
  await writeJsonAtomic(paths.edits(clipId), StoredClipEditsSchema.parse(edits));
}

// R7: back to the pipeline's version; the history goes too
async function clearEdits(paths: ProjectPaths, clipId: string) {
  await rm(paths.edits(clipId), { force: true });
  await rm(historyPath(paths, clipId), { force: true });
}

// the edges span the main track; everything else stays in `edits` for the stages that use it
function applyEdits(clip: Clip, stored: StoredClipEdits | undefined): EffectiveClip {
  if (!stored) return clip;
  const edits = migrateEdits(stored, clip);
  const start = edits.main[0]?.srcStart ?? clip.start;
  const end = edits.main.at(-1)?.srcEnd ?? clip.end;
  return { ...clip, start, end, edits, ...(edits.words ? { words: wordsToEdited(edits.main, edits.words) } : {}) };
}

// one clip as the per-clip stages must see it; undefined when snap no longer lists it
async function readEffectiveClip(paths: ProjectPaths, clipId: string, log: Logger) {
  const file = await readJsonFile(paths.clips, ClipsSchema, log);
  const clip = file?.clips.find((item) => item.id === clipId);
  if (!clip) return undefined;
  return applyEdits(clip, await readEdits(paths, clipId, log));
}

// a corrupt history is dropped (logged by readJsonFile); the document itself still loads (Errors)
async function readHistory(paths: ProjectPaths, clipId: string, log: Logger): Promise<EditHistory> {
  return (await readJsonFile(historyPath(paths, clipId), EditHistorySchema, log)) ?? { schemaVersion: 1, cursor: 0, entries: [] };
}

async function writeDocument(paths: ProjectPaths, clipId: string, doc: ClipEdits | null) {
  if (doc) await writeEdits(paths, clipId, doc);
  else await rm(paths.edits(clipId), { force: true });
}

// R5: write the new document and record the step; redo steps past the cursor are dropped
async function commitEdits(paths: ProjectPaths, clipId: string, before: ClipEdits | undefined, after: ClipEdits, at: Date, log: Logger) {
  await writeDocument(paths, clipId, after);
  const history = await readHistory(paths, clipId, log);
  const entries = history.entries.slice(0, history.cursor);
  const top = entries.at(-1);
  if (top && at.getTime() - Date.parse(top.at) < COALESCE_MS) entries[entries.length - 1] = { ...top, at: at.toISOString(), after };
  else entries.push({ at: at.toISOString(), before: before ?? null, after });
  const kept = entries.slice(-HISTORY_CAP);
  await writeJsonAtomic(historyPath(paths, clipId), { schemaVersion: 1, cursor: kept.length, entries: kept } satisfies EditHistory);
}

// moves one step back (or forward); false when there is nothing to undo (redo)
async function stepEdits(paths: ProjectPaths, clipId: string, direction: "undo" | "redo", log: Logger) {
  const history = await readHistory(paths, clipId, log);
  const index = direction === "undo" ? history.cursor - 1 : history.cursor;
  const entry = history.entries[index];
  if (!entry) return false;
  await writeDocument(paths, clipId, direction === "undo" ? entry.before : entry.after);
  await writeJsonAtomic(historyPath(paths, clipId), { ...history, cursor: direction === "undo" ? index : index + 1 });
  return true;
}

async function historyState(paths: ProjectPaths, clipId: string, log: Logger) {
  const history = await readHistory(paths, clipId, log);
  return { canUndo: history.cursor > 0, canRedo: history.cursor < history.entries.length };
}

export { applyEdits, clearEdits, commitEdits, historyState, migrateEdits, readEdits, readEffectiveClip, stepEdits, writeEdits };
export type { EffectiveClip };
