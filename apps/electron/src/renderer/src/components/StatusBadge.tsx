import { CircleAlert, CircleCheck, CirclePause, Clock, LoaderCircle, Sparkles } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type { ProjectStatus, StatusKind } from "../lib/status";

const ICONS: Record<StatusKind, typeof Clock> = {
  new: Sparkles,
  waiting: Clock,
  running: LoaderCircle,
  ready: CircleCheck,
  failed: CircleAlert,
  stopped: CirclePause,
};

const VARIANTS: Record<StatusKind, "default" | "secondary" | "destructive" | "outline"> = {
  new: "outline",
  waiting: "secondary",
  running: "secondary",
  ready: "default",
  failed: "destructive",
  stopped: "outline",
};

function StatusBadge({ status }: { status: ProjectStatus }) {
  const Icon = ICONS[status.kind];
  return (
    <Badge variant={VARIANTS[status.kind]}>
      <Icon className={status.kind === "running" ? "animate-spin" : undefined} />
      {status.label}
    </Badge>
  );
}

export { StatusBadge };
