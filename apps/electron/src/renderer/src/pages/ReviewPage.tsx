import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, CircleCheck, LoaderCircle, Redo2, Undo2 } from "lucide-react";
import { endAfter, nearestWord, startBefore } from "@shared/trim";
import type { ClipDetail, ClipPatch } from "@shared/types";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { ClipPreview } from "../components/review/ClipPreview";
import { Inspector } from "../components/review/Inspector";
import { ReviewClipList } from "../components/review/ReviewClipList";
import { TrimBar } from "../components/review/TrimBar";
import { api } from "../lib/api";
import { strings } from "../lib/strings";
import { useJobsStore } from "../store/jobsStore";
import { useNavStore } from "../store/navStore";
import { useSettingsStore } from "../store/settingsStore";

const SKIP_SEC = 5; // J/L

// the clip's words with the playing one lit; click to seek (SPEC-150 layout)
function TranscriptStrip({ clip, time, onSeek }: { clip: ClipDetail; time: number; onSeek: (time: number) => void }) {
  const t = time - clip.start;
  return (
    <p lang={clip.language} className="max-h-16 overflow-y-auto text-sm leading-relaxed">
      {clip.words.map((word, index) => (
        <button
          key={index}
          type="button"
          tabIndex={-1} // ←/→ walk the words (R5); a tab stop per word would bury the inspector
          onClick={() => onSeek(clip.start + word.s)}
          className={cn("rounded px-0.5 hover:bg-accent", t >= word.s && t < word.e && "bg-primary/20 text-foreground")}
        >
          {word.w}
        </button>
      ))}
    </p>
  );
}

// SPEC-150: review, trim, fix captions and export, one project at a time
function ReviewPage({ projectId, initialClipId }: { projectId: string; initialClipId?: string }) {
  const go = useNavStore((store) => store.go);
  const view = useSettingsStore((store) => store.view);
  const job = useJobsStore((store) => store.byProject[projectId]);
  const [clips, setClips] = useState<Record<string, ClipDetail>>({});
  const [order, setOrder] = useState<string[]>([]);
  const [selected, setSelected] = useState<string | undefined>(initialClipId);
  const [time, setTime] = useState(0);
  const [saving, setSaving] = useState<"idle" | "saving" | "saved">("idle");
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [confirmStale, setConfirmStale] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  // every clip's detail, sorted by score; the list needs edited/stale flags for all of them
  const loadAll = useCallback(async () => {
    const project = await api.invoke("project:get", { id: projectId });
    if (!project) {
      setError(strings.project.notFound);
      return;
    }
    const loaded = await Promise.all(project.clips.map((clip) => api.invoke("clip:get", { projectId, clipId: clip.id })));
    const details = loaded.flatMap((result) => (result.ok ? [result.clip] : []));
    setClips(Object.fromEntries(details.map((clip) => [clip.id, clip])));
    const ids = [...details].sort((a, b) => b.total - a.total).map((clip) => clip.id);
    setOrder(ids);
    setSelected((current) => (current && ids.includes(current) ? current : ids[0]));
  }, [projectId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // a finished re-render brings new files: reload
  const rendering = job?.kind === "clips" && (job.status === "queued" || job.status === "running");
  const lastStatus = useRef(job?.status);
  useEffect(() => {
    if (lastStatus.current !== job?.status && job?.status === "done") void loadAll();
    lastStatus.current = job?.status;
  }, [job?.status, loadAll]);

  const clip = selected ? clips[selected] : undefined;
  const list = useMemo(() => order.flatMap((id) => (clips[id] ? [clips[id]] : [])), [order, clips]);
  // R10: export defaults to the kept clips, else every clip not discarded
  const exportIds = useMemo(() => {
    const kept = list.filter((item) => item.status === "kept");
    return (kept.length > 0 ? kept : list.filter((item) => item.status !== "discarded")).map((item) => item.id);
  }, [list]);

  // R1: every change saves at once; the answer is the clip as main now sees it
  const patch = useCallback(
    async (id: string, change: ClipPatch) => {
      setSaving("saving");
      const result = await api.invoke("clip:update", { projectId, clipId: id, patch: change });
      if (result.ok) {
        setClips((current) => ({ ...current, [id]: result.clip }));
        setError(undefined);
        setSaving("saved");
      } else {
        setError(result.message);
        setSaving("idle");
      }
    },
    [projectId],
  );

  async function reset() {
    if (!clip) return;
    const result = await api.invoke("clip:reset", { projectId, clipId: clip.id });
    if (result.ok) setClips((current) => ({ ...current, [clip.id]: result.clip }));
    else setError(result.message);
  }

  // SPEC-210 R5: one step through the clip's history, kept by main
  async function step(direction: "undo" | "redo") {
    if (!clip) return;
    const result = await api.invoke(direction === "undo" ? "clip:undo" : "clip:redo", { projectId, clipId: clip.id });
    if (result.ok) setClips((current) => ({ ...current, [clip.id]: result.clip }));
    else setError(result.message);
  }

  async function rerender(ids: string[]) {
    if (ids.length === 0) return;
    const result = await api.invoke("clip:rerender", { projectId, clipIds: ids });
    setError(result.ok ? undefined : result.message);
  }

  async function exportNow() {
    setConfirmStale(false);
    const result = await api.invoke("clip:export", { projectId, clipIds: exportIds });
    if (result.ok) setNotice(strings.review.exported(result.files, result.folder));
    else setError(result.message);
  }

  // R6: stale clips are re-rendered first, or exported as they were, never silently
  function exportSelected() {
    if (exportIds.some((id) => clips[id]?.stale)) setConfirmStale(true);
    else void exportNow();
  }

  const seek = useCallback((target: number) => {
    const video = videoRef.current;
    if (video) video.currentTime = target;
  }, []);

  // R5: keyboard, off while typing
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable=true]")) return;
      // SPEC-210 R8: Ctrl+Z undo, Ctrl+Shift+Z / Ctrl+Y redo
      if ((event.ctrlKey || event.metaKey) && !event.altKey) {
        const ctrlKey = event.key.toLowerCase();
        if (ctrlKey === "z" || ctrlKey === "y") {
          event.preventDefault();
          void step(ctrlKey === "y" || event.shiftKey ? "redo" : "undo");
        }
        return;
      }
      if (event.altKey) return;
      const video = videoRef.current;
      if (!clip) return;
      const words = clip.nearbyWords;
      const index = order.indexOf(clip.id);
      const key = event.key.toLowerCase();
      const handled = () => event.preventDefault();
      if (key === " " || key === "k") {
        handled();
        if (video) void (video.paused ? video.play() : video.pause());
      } else if (key === "j") {
        handled();
        seek(Math.max(clip.start, time - SKIP_SEC));
      } else if (key === "l") {
        handled();
        seek(Math.min(clip.end, time + SKIP_SEC));
      } else if (key === "i" || key === "o") {
        handled();
        // snapped and checked by main (R2)
        void patch(clip.id, key === "i" ? { start: snapTo(words, time, "start", clip.limits.durationSec) } : { end: snapTo(words, time, "end", clip.limits.durationSec) });
      } else if (key === "arrowleft" || key === "arrowright") {
        handled();
        const next = key === "arrowright" ? words.find((word) => word.s > time + 0.01) : [...words].reverse().find((word) => word.s < time - 0.05);
        if (next) seek(next.s);
      } else if (key === "arrowup" || key === "arrowdown") {
        handled();
        const nextId = order[index + (key === "arrowdown" ? 1 : -1)];
        if (nextId) setSelected(nextId);
      } else if (key === "e") {
        handled();
        exportSelected();
      } else if (key === "r") {
        handled();
        void rerender([clip.id]);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <div className="flex h-[calc(100vh-4rem)] min-h-0 flex-col gap-3">
      <div className="flex items-center gap-3">
        <Button variant="ghost" size="sm" onClick={() => go({ page: "project", id: projectId })}>
          <ArrowLeft />
          {strings.review.back}
        </Button>
        <span className="text-xs text-muted-foreground">{strings.review.keys}</span>
        <Button variant="ghost" size="icon-sm" aria-label={strings.review.undo} title={strings.review.undo} disabled={!clip?.canUndo} onClick={() => void step("undo")}>
          <Undo2 />
        </Button>
        <Button variant="ghost" size="icon-sm" aria-label={strings.review.redo} title={strings.review.redo} disabled={!clip?.canRedo} onClick={() => void step("redo")}>
          <Redo2 />
        </Button>
        <span className="ml-auto flex items-center gap-1.5 text-xs text-muted-foreground" aria-live="polite">
          {saving === "saving" ? <LoaderCircle className="size-3 animate-spin" /> : saving === "saved" ? <CircleCheck className="size-3" /> : null}
          {saving === "saving" ? strings.review.saving : saving === "saved" ? strings.review.saved : null}
        </span>
      </div>

      {error ? (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      {notice ? (
        <Alert>
          <AlertDescription>{notice}</AlertDescription>
        </Alert>
      ) : null}

      <div className="grid min-h-0 flex-1 grid-cols-[minmax(200px,260px)_minmax(0,1fr)_minmax(240px,300px)] grid-rows-[minmax(0,1fr)] gap-4">
        <ReviewClipList clips={list} selected={selected} onSelect={setSelected} onStatus={(id, status) => void patch(id, { status })} />

        <div className="flex min-h-0 min-w-0 flex-col gap-3">
          {clip ? (
            <>
              <ClipPreview clip={clip} videoRef={videoRef} time={time} onTime={setTime} />
              <TrimBar clip={clip} time={time} onTrim={(edges) => void patch(clip.id, edges)} onSeek={seek} />
              <TranscriptStrip clip={clip} time={time} onSeek={seek} />
            </>
          ) : (
            <p className="text-sm text-muted-foreground">{strings.review.gone}</p>
          )}
        </div>

        {clip ? (
          <Inspector
            clip={clip}
            styles={view?.captionStyles ?? []}
            onPatch={(change) => void patch(clip.id, change)}
            onReset={() => void reset()}
            onRerender={() => void rerender(list.filter((item) => item.stale).map((item) => item.id).concat(clip.stale ? [] : [clip.id]))}
            onExport={exportSelected}
            exportCount={exportIds.length}
            rendering={rendering}
          />
        ) : (
          <div />
        )}
      </div>

      <AlertDialog open={confirmStale} onOpenChange={setConfirmStale}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{strings.review.stale}</AlertDialogTitle>
            <AlertDialogDescription>{strings.review.staleExport}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => void exportNow()}>{strings.review.exportOld}</AlertDialogCancel>
            <AlertDialogAction onClick={() => void rerender(exportIds.filter((id) => clips[id]?.stale))}>{strings.review.rerender}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

// I/O at the playhead: the nearest word boundary with R2's margins (main checks the length limits)
function snapTo(words: ClipDetail["nearbyWords"], time: number, edge: "start" | "end", durationSec: number) {
  if (words.length === 0) return time;
  const index = nearestWord(words, time, edge);
  return edge === "start" ? startBefore(words, index) : endAfter(words, index, durationSec);
}

export { ReviewPage };
