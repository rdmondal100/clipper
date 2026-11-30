import { useCallback, useEffect, useState } from "react";
import {
  ArrowLeft,
  Check,
  Circle,
  CircleAlert,
  Film,
  FolderOpen,
  Info,
  LoaderCircle,
  Play,
  RotateCw,
  Sparkles,
  Square,
  SquarePen,
  Trash2,
  X,
} from "lucide-react";
import type { ClipResult, Job, ProjectDetail } from "@shared/types";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorAlert } from "../components/ErrorAlert";
import { LanguageBadge } from "../components/LanguageBadge";
import { StatusBadge } from "../components/StatusBadge";
import { api } from "../lib/api";
import { etaText, formatDuration } from "../lib/eta";
import { stageList } from "../lib/stages";
import type { StageState } from "../lib/stages";
import { projectStatus } from "../lib/status";
import { strings } from "../lib/strings";
import { useJobsStore } from "../store/jobsStore";
import { useNavStore } from "../store/navStore";
import { useProjectsStore } from "../store/projectsStore";

function StageIcon({ state }: { state: StageState }) {
  if (state === "done") return <Check className="size-4 text-emerald-600" />;
  if (state === "running") return <LoaderCircle className="size-4 animate-spin text-primary" />;
  if (state === "failed") return <X className="size-4 text-destructive" />;
  return <Circle className="size-3 text-muted-foreground/50" />;
}

// ticks once a second while a job runs, for the elapsed time and the ETA
function useNow(active: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

function ProgressPanel({ job }: { job: Job }) {
  const [stopping, setStopping] = useState(false);
  const [error, setError] = useState<string>();
  const running = job.status === "running";
  const now = useNow(running);
  const elapsedMs = job.startedAt ? now - new Date(job.startedAt).getTime() : 0;
  const eta = running ? etaText(job.overall, elapsedMs) : undefined;
  const stages = stageList(job);
  const current = stages.find((stage) => stage.state === "running");

  async function cancel() {
    setStopping(true);
    const result = await api.invoke("job:cancel", { jobId: job.id });
    if (!result.ok) setError(result.message);
    setStopping(false);
  }

  return (
    <Card>
      <CardContent className="flex flex-col gap-5">
        <div className="flex flex-col gap-2">
          <div className="flex items-baseline justify-between gap-4 text-sm">
            <span className="font-medium">{strings.project.overall}</span>
            <span className="text-muted-foreground tabular-nums">
              {Math.floor(job.overall * 100)}%{running && job.startedAt ? ` · ${strings.project.elapsed(formatDuration(elapsedMs / 1000))}` : ""}
              {eta ? ` · ${eta}` : ""}
            </span>
          </div>
          <Progress value={job.overall * 100} className="h-2" />
          {job.status === "queued" ? <p className="text-xs text-muted-foreground">{strings.project.queuedHint}</p> : null}
        </div>

        <ol className="flex flex-col gap-2.5">
          {stages.map((stage) => (
            <li key={stage.name} className="flex flex-col gap-1.5">
              <div className="flex items-center gap-3 text-sm">
                <span className="flex size-5 items-center justify-center">
                  <StageIcon state={stage.state} />
                </span>
                <span className={stage.state === "waiting" ? "text-muted-foreground" : undefined}>{stage.label}</span>
                {stage.note ? <span className="text-xs text-muted-foreground">· {stage.note}</span> : null}
              </div>
              {stage === current ? <Progress value={job.stageProgress * 100} className="ml-8 w-auto" /> : null}
            </li>
          ))}
        </ol>

        {error ? <ErrorAlert>{error}</ErrorAlert> : null}
        <div>
          <Button variant="outline" disabled={stopping} onClick={() => void cancel()}>
            {stopping ? <LoaderCircle className="animate-spin" /> : <Square />}
            {stopping ? strings.project.cancelling : strings.project.cancel}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function ClipCard({ clip, projectId, lang }: { clip: ClipResult; projectId: string; lang: string }) {
  const [error, setError] = useState<string>();
  const video = clip.files[0]?.video;

  async function call(channel: "clip:open" | "clip:reveal") {
    if (!video) return;
    const result = await api.invoke(channel, { projectId, file: video });
    setError(result.ok ? undefined : result.message);
  }

  return (
    <Card size="sm" className="flex-row gap-4 p-3">
      <div className="flex aspect-[9/16] w-24 shrink-0 items-center justify-center overflow-hidden rounded-md bg-muted">
        {clip.thumbnail ? <img src={clip.thumbnail} alt="" className="size-full object-cover" /> : <Film className="size-6 text-muted-foreground/50" />}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <p lang={lang} className="line-clamp-2 font-medium leading-snug">
          {clip.title}
        </p>
        <p lang={lang} className="line-clamp-2 text-sm text-muted-foreground">
          {clip.hook}
        </p>
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
          <span className="tabular-nums">{formatDuration(clip.end - clip.start)}</span>
          <span>·</span>
          <span>{strings.project.score(clip.total)}</span>
          {clip.flags.map((flag) => (
            <Badge key={flag} variant="outline" className="text-[0.7rem]">
              {strings.project.flags[flag] ?? flag}
            </Badge>
          ))}
        </div>
        {error ? <p className="text-xs text-destructive">{error}</p> : null}
        <div className="mt-auto flex gap-2 pt-1">
          <Button size="sm" disabled={!video} onClick={() => void call("clip:open")}>
            <Play />
            {strings.project.play}
          </Button>
          <Button size="sm" variant="outline" disabled={!video} onClick={() => void call("clip:reveal")}>
            <FolderOpen />
            {strings.project.reveal}
          </Button>
        </div>
      </div>
    </Card>
  );
}

function DeleteProject({ id }: { id: string }) {
  const go = useNavStore((store) => store.go);
  const [error, setError] = useState<string>();

  async function remove() {
    const result = await api.invoke("project:delete", { id });
    if (!result.ok) {
      setError(result.message);
      return;
    }
    await useProjectsStore.getState().refresh();
    go({ page: "projects" });
  }

  return (
    <div className="flex flex-col gap-2">
      <AlertDialog>
        <AlertDialogTrigger asChild>
          <Button variant="ghost" size="sm" className="self-start text-muted-foreground hover:text-destructive">
            <Trash2 />
            {strings.project.deleteProject}
          </Button>
        </AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{strings.project.deleteTitle}</AlertDialogTitle>
            <AlertDialogDescription>{strings.project.deleteBody}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{strings.common.cancel}</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => void remove()}>
              {strings.common.delete}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {error ? <ErrorAlert>{error}</ErrorAlert> : null}
    </div>
  );
}

// SPEC-140 screen 3
function ProjectPage({ id }: { id: string }) {
  const go = useNavStore((store) => store.go);
  const job = useJobsStore((store) => store.byProject[id]);
  const [detail, setDetail] = useState<ProjectDetail | null | undefined>();
  const [error, setError] = useState<string>();
  const [starting, setStarting] = useState(false);

  const load = useCallback(async () => setDetail(await api.invoke("project:get", { id })), [id]);

  // load on open, and again when a run ends (clips, thumbnails, a source that went missing)
  const finishedKey = job && job.status !== "running" && job.status !== "queued" ? `${job.id}:${job.status}` : "";
  // SPEC-200 R1: each time the runner moves on, the clip it just rendered can be listed
  const stepKey = job?.status === "running" ? `${job.stage ?? ""}:${job.clipId ?? ""}` : "";
  useEffect(() => {
    void load();
  }, [load, finishedKey, stepKey]);

  async function start() {
    setStarting(true);
    setError(undefined);
    const result = await api.invoke("job:start", { projectId: id });
    if (!result.ok) setError(result.message);
    setStarting(false);
  }

  if (detail === undefined) {
    return (
      <div className="mx-auto flex max-w-4xl flex-col gap-4 p-6">
        <Skeleton className="h-8 w-80" />
        <Skeleton className="h-64" />
      </div>
    );
  }

  if (detail === null) {
    return (
      <div className="mx-auto flex max-w-4xl flex-col gap-4 p-6">
        <ErrorAlert>{strings.project.notFound}</ErrorAlert>
        <Button variant="outline" className="self-start" onClick={() => go({ page: "projects" })}>
          <ArrowLeft />
          {strings.project.back}
        </Button>
      </div>
    );
  }

  const status = projectStatus(job, detail.clipCount);
  const active = job?.status === "queued" || job?.status === "running";
  const startButton = (label: string, Icon: typeof RotateCw) => (
    <Button onClick={() => void start()} disabled={starting}>
      {starting ? <LoaderCircle className="animate-spin" /> : <Icon />}
      {label}
    </Button>
  );

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-6 p-6 pb-16">
      <div className="flex flex-col gap-3">
        <Button variant="ghost" size="sm" className="-ml-2 self-start text-muted-foreground" onClick={() => go({ page: "projects" })}>
          <ArrowLeft />
          {strings.project.back}
        </Button>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-2">
            <h1 className="text-2xl font-semibold tracking-tight break-words">{detail.name}</h1>
            <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
              <LanguageBadge language={detail.language} />
              <StatusBadge status={status} />
              <span className="truncate" title={detail.sourceName}>
                {strings.project.source}: {detail.sourceName}
              </span>
            </div>
          </div>
          <Button variant="outline" onClick={() => void api.invoke("project:open-folder", { id })}>
            <FolderOpen />
            {strings.project.openFolder}
          </Button>
        </div>
      </div>

      {error ? <ErrorAlert>{error}</ErrorAlert> : null}
      {detail.sourceMissing && !active ? <ErrorAlert>{strings.project.sourceMissingNow}</ErrorAlert> : null}

      {job && active ? <ProgressPanel job={job} /> : null}

      {active && detail.clips.some((clip) => clip.files.length > 0) ? (
        <section className="flex flex-col gap-4">
          <h2 className="text-lg font-semibold">{strings.project.clipsSoFar(detail.clips.filter((clip) => clip.files.length > 0).length)}</h2>
          <div className="grid gap-3 lg:grid-cols-2">
            {detail.clips
              .filter((clip) => clip.files.length > 0)
              .map((clip) => (
                <ClipCard key={clip.id} clip={clip} projectId={id} lang={detail.language} />
              ))}
          </div>
        </section>
      ) : null}

      {job?.status === "failed" ? (
        <Alert variant="destructive">
          <CircleAlert />
          <AlertTitle>{strings.project.failedTitle(job.error?.stage ? strings.stages[job.error.stage] : undefined)}</AlertTitle>
          <AlertDescription className="flex flex-col gap-3">
            <p>{job.error?.sourceMissing ? strings.project.sourceMissing : job.error?.message}</p>
            <div className="flex items-center gap-3">
              {startButton(strings.project.retry, RotateCw)}
              <span className="text-xs">{strings.project.retryHint}</span>
            </div>
          </AlertDescription>
        </Alert>
      ) : null}

      {job?.status === "cancelled" ? (
        <Alert>
          <Info />
          <AlertTitle>{strings.project.stoppedTitle}</AlertTitle>
          <AlertDescription className="flex flex-col gap-3">
            <p>{strings.project.stoppedBody}</p>
            <div>{startButton(strings.project.continue, RotateCw)}</div>
          </AlertDescription>
        </Alert>
      ) : null}

      {!job ? <div>{startButton(strings.project.start, Sparkles)}</div> : null}

      {job && job.warnings.length > 0 ? (
        <Alert>
          <Info />
          <AlertTitle>{strings.project.warnings}</AlertTitle>
          <AlertDescription>
            <ul className="list-disc space-y-1 pl-4">
              {job.warnings.map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      ) : null}

      {job?.status === "done" ? (
        <section className="flex flex-col gap-4">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-lg font-semibold">{strings.project.clipsTitle}</h2>
            {detail.clips.length > 0 ? (
              <div className="flex gap-2">
                <Button variant="outline" onClick={() => void api.invoke("project:open-folder", { id, sub: "exports" })}>
                  <FolderOpen />
                  {strings.project.openExports}
                </Button>
                <Button onClick={() => go({ page: "review", projectId: id })}>
                  <SquarePen />
                  {strings.review.open}
                </Button>
              </div>
            ) : null}
          </div>
          {detail.clips.length === 0 ? (
            <p className="text-sm text-muted-foreground">{strings.project.noClips}</p>
          ) : (
            <div className="grid gap-3 lg:grid-cols-2">
              {detail.clips.map((clip) => (
                <ClipCard key={clip.id} clip={clip} projectId={id} lang={detail.language} />
              ))}
            </div>
          )}
        </section>
      ) : null}

      {!active ? <DeleteProject id={id} /> : null}
    </div>
  );
}

export { ProjectPage };
