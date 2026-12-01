// SPEC-150: the review editor's view of one clip, the edits it saves, and export. No Electron here:
// main passes in where projects live and the caption styles.
import { copyFile, mkdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { mediaUrl } from "@shared/media";
import { retimeWords } from "@shared/retime";
import { CandidatesSchema, ClipsSchema, ExportMetaSchema, LoudnessSchema, ReframeSchema, TranscriptSchema } from "@shared/schemas";
import type { CaptionStylesFile, Clip, ClipEdits, MainSegment, Project, Transcript, Word } from "@shared/schemas";
import { editedDuration, wordsToEdited, wordsToSource } from "@shared/timeMap";
import type { ClipDetail, ClipPatch, Result } from "@shared/types";
import { buildPages, effectiveWords } from "../pipeline/captions/pages";
import { BUILT_IN_CAPTION_STYLES, resolveCaptionStyle } from "../pipeline/captions/styles";
import type { Logger } from "../pipeline/log";
import { applyEdits, clearEdits, commitEdits, historyState, migrateEdits, projectPaths, readEdits, readJsonFile, readProject, stepEdits } from "../pipeline/project";
import type { EffectiveClip, ProjectPaths } from "../pipeline/project";

type ClipServiceDeps = {
  projectDir: (projectId: string) => string | undefined;
  captionStyles: () => Promise<CaptionStylesFile>;
  log: Logger;
  now?: () => Date;
};

const AROUND_SEC = 10; // waveform and snapping words around the clip
const ROUND = (value: number) => Math.round(value * 1000) / 1000;

const MESSAGES = {
  noProject: "This project no longer exists.",
  noClip: "This clip is gone. Go back to the project to see its clips.",
  noTranscript: "This project's transcript is missing. Run the project again.",
  badRange: "The clip's start must come before its end, inside the video.",
  tooShort: (minSec: number) => `A clip must be at least ${minSec} s long (the project's shortest length).`,
  tooLong: (maxSec: number) => `A clip can be at most ${maxSec} s long (the project's longest length).`,
  insideWord: "A clip edge can't cut through a word. Drag it to a gap between words.",
  pageCount: "The caption text no longer matches the clip's pages. Reload the clip and try again.",
  noRender: (id: string) => `Clip ${id} hasn't been rendered yet. Re-render it first.`,
  exportFailed: (folder: string, reason: string) => `Couldn't export to ${folder}: ${reason}`,
};

// one clip with everything around it, as load() reads it
type Loaded = { paths: ProjectPaths; project: Project; listed: Clip; clip: EffectiveClip; edits: ClipEdits | undefined; transcript: Transcript };

function createClipService(deps: ClipServiceDeps) {
  const { log } = deps;
  const now = deps.now ?? (() => new Date());

  // everything about one clip, read fresh each time (files are the source of truth, ADR-0005)
  async function load(projectId: string, clipId: string): Promise<Loaded | { error: string }> {
    const dir = deps.projectDir(projectId);
    if (!dir) return { error: MESSAGES.noProject };
    const paths = projectPaths(dir);
    const project = await readProject(dir, log).catch(() => undefined);
    if (!project) return { error: MESSAGES.noProject };
    const clips = await readJsonFile(paths.clips, ClipsSchema, log);
    const listed = clips?.clips.find((item) => item.id === clipId);
    if (!listed) return { error: MESSAGES.noClip };
    const transcript = await readJsonFile(paths.transcript, TranscriptSchema, log);
    if (!transcript) return { error: MESSAGES.noTranscript };
    const stored = await readEdits(paths, clipId, log);
    const edits = stored && migrateEdits(stored, listed); // SPEC-210 R1
    return { paths, project, listed, clip: applyEdits(listed, edits), edits, transcript };
  }

  async function detail(projectId: string, loaded: Loaded): Promise<ClipDetail> {
    const { paths, project, listed, clip, edits, transcript } = loaded;
    const language = project.language;
    const duration = edits ? editedDuration(edits.main) : clip.end - clip.start;
    const words = effectiveWords(clip, transcript.words);
    const pages = buildPages(words, language, duration);
    const loudness = await readJsonFile(paths.loudness, LoudnessSchema, log);
    const windowSec = loudness?.windowSec ?? 0.5;
    const from = Math.max(0, clip.start - AROUND_SEC);
    const first = Math.floor(from / windowSec);
    const last = Math.ceil(Math.min(transcript.durationSec, clip.end + AROUND_SEC) / windowSec);
    const candidates = await readJsonFile(paths.candidates, CandidatesSchema, log);
    const reason = candidates?.candidates.find((item) => item.id === listed.candidateId)?.reason;
    const reframe = await readJsonFile(paths.reframe(clip.id), ReframeSchema, log);
    const meta = await readJsonFile(paths.exportMeta(clip.id), ExportMetaSchema, log);
    const files = (meta?.files ?? []).map((file) => ({ presetId: file.presetId, video: mediaUrl(projectId, file.video), thumbnail: mediaUrl(projectId, file.thumbnail) }));
    const renderedAt = meta?.files[0] ? (await stat(join(paths.dir, ...meta.files[0].video.split("/"))).catch(() => undefined))?.mtimeMs : undefined;
    const editedAt = edits ? Date.parse(edits.updatedAt) : undefined;
    const { canUndo, canRedo } = await historyState(paths, clip.id, log);
    const proxyExists = (await stat(paths.proxy).catch(() => undefined))?.isFile() ?? false;
    const chosenStyle = edits?.captionStyle ?? project.settings.captionStyle;
    const { style } = resolveCaptionStyle(await deps.captionStyles().catch(() => BUILT_IN_CAPTION_STYLES), chosenStyle);
    return {
      projectId,
      id: clip.id,
      language,
      title: clip.title,
      hook: clip.hook,
      ...(reason ? { reason } : {}),
      total: clip.total,
      flags: clip.flags,
      start: clip.start,
      end: clip.end,
      original: { start: listed.start, end: listed.end },
      words,
      pages,
      nearbyWords: transcript.words.filter((word) => word.e >= clip.start - AROUND_SEC && word.s <= clip.end + AROUND_SEC),
      waveform: { start: first * windowSec, windowSec, dbfs: (loudness?.dbfs ?? []).slice(first, last) },
      ...(reframe ? { reframe } : {}),
      ...(proxyExists ? { proxy: mediaUrl(projectId, "media/proxy_480p.mp4") } : {}),
      files,
      captionStyle: style,
      layout: edits?.layout ?? "auto",
      facecamPlacement: edits?.facecamPlacement ?? "project",
      gaming: project.settings.contentType === "gaming",
      ...(edits?.status ? { status: edits.status } : {}),
      edited: edits !== undefined,
      canUndo,
      canRedo,
      stale: editedAt !== undefined && (renderedAt === undefined || editedAt > renderedAt),
      limits: { minSec: project.settings.minSec, maxSec: project.settings.maxSec, durationSec: transcript.durationSec },
    };
  }

  async function get(projectId: string, clipId: string): Promise<Result<{ clip: ClipDetail }>> {
    const loaded = await load(projectId, clipId);
    if ("error" in loaded) return { ok: false, message: loaded.error };
    return { ok: true, clip: await detail(projectId, loaded) };
  }

  // R2: an edge inside a word, or a length outside the project's limits, is refused
  function checkRange(start: number, end: number, loaded: Loaded): string | undefined {
    const { project, transcript } = loaded;
    if (!(start >= 0 && end > start && end <= transcript.durationSec + 1e-6)) return MESSAGES.badRange;
    if (end - start < project.settings.minSec - 1e-6) return MESSAGES.tooShort(project.settings.minSec);
    if (end - start > project.settings.maxSec + 1e-6) return MESSAGES.tooLong(project.settings.maxSec);
    const cuts = (t: number) => transcript.words.some((word) => word.s < t - 1e-6 && word.e > t + 1e-6);
    if (cuts(start) || cuts(end)) return MESSAGES.insideWord;
    return undefined;
  }

  async function update(projectId: string, clipId: string, patch: ClipPatch): Promise<Result<{ clip: ClipDetail }>> {
    const loaded = await load(projectId, clipId);
    if ("error" in loaded) return { ok: false, message: loaded.error };
    const { paths, project, clip, edits } = loaded;
    const start = ROUND(patch.start ?? clip.start);
    const end = ROUND(patch.end ?? clip.end);
    const rangeChanged = start !== clip.start || end !== clip.end;
    if (rangeChanged) {
      const problem = checkRange(start, end, loaded);
      if (problem) return { ok: false, message: problem };
    }

    // SPEC-210: a trim moves the outer edges of the main track; inner cuts stay
    const main = moveEdges(edits?.main ?? [{ id: "s1", srcStart: clip.start, srcEnd: clip.end }], start, end);
    if (!main) return { ok: false, message: MESSAGES.badRange };
    // edited words are on source time (SPEC-210 R4): a trim only drops the ones now outside the clip
    let words: Word[] | undefined = edits?.words?.filter((word) => (word.s + word.e) / 2 >= start && (word.s + word.e) / 2 < end);
    // R3: each page's new text is aligned with its old words, so unchanged words keep their times
    if (patch.pageTexts) {
      const current = effectiveWords({ start, end, edits: { main }, ...(words ? { words: wordsToEdited(main, words) } : {}) }, loaded.transcript.words);
      const pages = buildPages(current, project.language, editedDuration(main));
      if (patch.pageTexts.length !== pages.length) return { ok: false, message: MESSAGES.pageCount };
      let next = 0;
      const edited = pages.flatMap((page, index) => {
        const count = (page.lineWords ?? []).flat().length;
        const old = current.slice(next, next + count);
        next += count;
        return retimeWords(old, (patch.pageTexts?.[index] ?? "").replace(/\n/g, " "), project.language, { start: page.start, end: page.end });
      });
      words = wordsToSource(main, edited);
    }

    // SPEC-085 R10: "project" drops the clip's own face reaction choice
    const { facecamPlacement: _dropped, words: _old, ...kept } = carried(edits);
    const { words: _old2, ...all } = carried(edits);
    const updated: ClipEdits = {
      ...(patch.facecamPlacement === "project" ? kept : all),
      schemaVersion: 2,
      main,
      ...(words ? { words } : {}),
      ...(patch.captionStyle !== undefined ? { captionStyle: patch.captionStyle } : {}),
      ...(patch.layout !== undefined ? { layout: patch.layout } : {}),
      ...(patch.facecamPlacement !== undefined && patch.facecamPlacement !== "project" ? { facecamPlacement: patch.facecamPlacement } : {}),
      ...(patch.status !== undefined ? { status: patch.status } : {}),
      updatedAt: now().toISOString(),
    };
    await commitEdits(paths, clipId, edits, updated, now(), log);
    return get(projectId, clipId);
  }

  // SPEC-210 R5: one step back or forward through the clip's history
  async function step(projectId: string, clipId: string, direction: "undo" | "redo"): Promise<Result<{ clip: ClipDetail }>> {
    const loaded = await load(projectId, clipId);
    if ("error" in loaded) return { ok: false, message: loaded.error };
    await stepEdits(loaded.paths, clipId, direction, log);
    return get(projectId, clipId);
  }

  const undo = (projectId: string, clipId: string) => step(projectId, clipId, "undo");
  const redo = (projectId: string, clipId: string) => step(projectId, clipId, "redo");

  // R7: back to the pipeline's version
  async function reset(projectId: string, clipId: string): Promise<Result<{ clip: ClipDetail }>> {
    const loaded = await load(projectId, clipId);
    if ("error" in loaded) return { ok: false, message: loaded.error };
    await clearEdits(loaded.paths, clipId);
    return get(projectId, clipId);
  }

  // every preset file of the chosen clips plus clips.txt; each file is copied to .tmp, then renamed (Errors)
  async function exportClips(projectId: string, clipIds: string[], folder: string): Promise<Result<{ folder: string; files: number }>> {
    const dir = deps.projectDir(projectId);
    if (!dir) return { ok: false, message: MESSAGES.noProject };
    const paths = projectPaths(dir);
    const lines: string[] = [];
    const copies: Array<{ from: string; to: string }> = [];
    for (const clipId of clipIds) {
      const meta = await readJsonFile(paths.exportMeta(clipId), ExportMetaSchema, log);
      if (!meta || meta.files.length === 0) return { ok: false, message: MESSAGES.noRender(clipId) };
      for (const file of meta.files) copies.push({ from: join(dir, ...file.video.split("/")), to: join(folder, file.video.split("/").pop() ?? `${clipId}.mp4`) });
      lines.push(`${clipId}`, meta.title, meta.hook, "");
    }
    try {
      await mkdir(folder, { recursive: true });
      for (const { from, to } of copies) {
        await copyFile(from, `${to}.tmp`);
        await rename(`${to}.tmp`, to);
      }
      // R9: titles in the project's own script, UTF-8 with a BOM so Notepad and Excel show them right
      await writeFile(join(folder, "clips.txt"), `﻿${lines.join("\r\n")}`, "utf8");
    } catch (error) {
      for (const { to } of copies) await rm(`${to}.tmp`, { force: true });
      return { ok: false, message: MESSAGES.exportFailed(folder, error instanceof Error ? error.message : String(error)) };
    }
    return { ok: true, folder, files: copies.length };
  }

  return { get, update, reset, undo, redo, exportClips, load };
}

// what a new version keeps from the last one (everything but its identity fields)
function carried(edits: ClipEdits | undefined): Omit<ClipEdits, "schemaVersion" | "main" | "updatedAt"> {
  if (!edits) return {};
  const { schemaVersion: _v, main: _m, updatedAt: _u, ...rest } = edits;
  return rest;
}

// SPEC-210 R2: new outer edges; a segment under 0.2 s or out of order is refused
const MIN_SEGMENT = 0.2;
function moveEdges(main: MainSegment[], start: number, end: number): MainSegment[] | undefined {
  const moved = main.map((segment, index) => ({
    ...segment,
    srcStart: index === 0 ? start : segment.srcStart,
    srcEnd: index === main.length - 1 ? end : segment.srcEnd,
  }));
  const ordered = moved.every((segment, index) => segment.srcEnd - segment.srcStart >= MIN_SEGMENT - 1e-6 && (index === 0 || segment.srcStart >= (moved[index - 1]?.srcEnd ?? 0) - 1e-6));
  return ordered ? moved : undefined;
}

// a project name as a Windows folder name: reserved characters out, NFC kept, no trailing dot/space
function safeFolderName(name: string) {
  const cleaned = name
    .normalize("NFC")
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[. ]+$/, "");
  const reserved = /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(cleaned);
  return cleaned === "" || reserved ? "Clips" : cleaned.slice(0, 100);
}

type ClipService = ReturnType<typeof createClipService>;

export { createClipService, MESSAGES, safeFolderName };
export type { ClipService, ClipServiceDeps };
