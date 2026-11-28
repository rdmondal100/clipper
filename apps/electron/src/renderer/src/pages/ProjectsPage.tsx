import { Film, Plus, Upload } from "lucide-react";
import type { ProjectSummary } from "@shared/types";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { LanguageBadge } from "../components/LanguageBadge";
import { StatusBadge } from "../components/StatusBadge";
import { useFileDrop } from "../hooks/useFileDrop";
import { projectStatus } from "../lib/status";
import { strings } from "../lib/strings";
import { useJobsStore } from "../store/jobsStore";
import { useNavStore } from "../store/navStore";
import { useProjectsStore } from "../store/projectsStore";

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

function ProjectCard({ project }: { project: ProjectSummary }) {
  const job = useJobsStore((store) => store.byProject[project.id]);
  const go = useNavStore((store) => store.go);
  const status = projectStatus(job, project.clipCount);

  return (
    <button type="button" className="group text-left" onClick={() => go({ page: "project", id: project.id })}>
      <Card className="h-full gap-0 overflow-hidden py-0 transition-shadow group-hover:shadow-md group-focus-visible:ring-3 group-focus-visible:ring-ring/50">
        <div className="flex h-40 items-center justify-center overflow-hidden bg-muted">
          {project.thumbnail ? (
            <img src={project.thumbnail} alt="" className="h-full w-auto object-contain" />
          ) : (
            <Film className="size-10 text-muted-foreground/50" />
          )}
        </div>
        <CardContent className="flex flex-col gap-2 p-4">
          <p className="line-clamp-2 font-medium leading-snug" title={project.name}>
            {project.name}
          </p>
          <div className="flex flex-wrap items-center gap-1.5">
            <LanguageBadge language={project.language} />
            <StatusBadge status={status} />
          </div>
          <p className="text-xs text-muted-foreground">{formatDate(project.createdAt)}</p>
        </CardContent>
      </Card>
    </button>
  );
}

// SPEC-140 screen 1
function ProjectsPage() {
  const projects = useProjectsStore((store) => store.projects);
  const loaded = useProjectsStore((store) => store.loaded);
  const go = useNavStore((store) => store.go);
  const { dragging, handlers } = useFileDrop((sourcePath) => go({ page: "new", sourcePath }));

  return (
    <div className="relative min-h-full p-6" {...handlers}>
      {dragging ? (
        <div className="pointer-events-none absolute inset-3 z-10 flex items-center justify-center rounded-xl border-2 border-dashed border-primary bg-background/90">
          <p className="flex items-center gap-2 text-lg font-medium">
            <Upload className="size-5" />
            {strings.projects.dropHint}
          </p>
        </div>
      ) : null}

      <h1 className="mb-5 text-2xl font-semibold tracking-tight">{strings.projects.title}</h1>

      {!loaded ? (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(14rem,1fr))] gap-4">
          {[0, 1, 2].map((index) => (
            <Skeleton key={index} className="h-64 rounded-xl" />
          ))}
        </div>
      ) : projects.length === 0 ? (
        <div className="mx-auto mt-16 flex max-w-md flex-col items-center gap-4 rounded-xl border-2 border-dashed p-10 text-center">
          <Film className="size-12 text-muted-foreground/60" />
          <h2 className="text-lg font-semibold">{strings.projects.emptyTitle}</h2>
          <p className="text-sm text-muted-foreground">{strings.projects.emptyBody}</p>
          <Button size="lg" onClick={() => go({ page: "new" })}>
            <Plus />
            {strings.nav.newProject}
          </Button>
        </div>
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(14rem,1fr))] gap-4">
          {projects.map((project) => (
            <ProjectCard key={project.id} project={project} />
          ))}
        </div>
      )}
    </div>
  );
}

export { ProjectsPage };
