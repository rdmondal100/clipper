import { Check, Film, Info, X } from "lucide-react";
import type { ClipDetail } from "@shared/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { formatDuration } from "../../lib/eta";
import { strings } from "../../lib/strings";

type ListProps = {
  clips: ClipDetail[]; // sorted by score
  selected?: string;
  onSelect: (id: string) => void;
  onStatus: (id: string, status: "kept" | "discarded") => void;
};

// SPEC-150 layout: left column. Thumbnail, title in the clip's language, length, score, flags, why (R10)
function ReviewClipList({ clips, selected, onSelect, onStatus }: ListProps) {
  return (
    <ScrollArea className="h-full pr-2">
      <ul className="flex flex-col gap-1.5" aria-label={strings.review.clips}>
        {clips.map((clip) => {
          const thumbnail = clip.files[0]?.thumbnail;
          const discarded = clip.status === "discarded";
          return (
            <li key={clip.id}>
              <div
                role="button"
                tabIndex={0}
                aria-current={clip.id === selected}
                onClick={() => onSelect(clip.id)}
                onKeyDown={(event) => event.key === "Enter" && onSelect(clip.id)}
                className={cn(
                  "flex gap-2.5 rounded-lg border p-2 text-left outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring",
                  clip.id === selected && "border-primary bg-accent",
                  discarded && "opacity-50",
                )}
              >
                <div className="flex aspect-[9/16] w-11 shrink-0 items-center justify-center overflow-hidden rounded bg-muted">
                  {thumbnail ? <img src={thumbnail} alt="" className="size-full object-cover" /> : <Film className="size-4 text-muted-foreground/50" />}
                </div>
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <p lang={clip.language} className="line-clamp-2 text-sm font-medium leading-snug">
                    {clip.title}
                  </p>
                  <div className="flex flex-wrap items-center gap-1 text-[0.7rem] text-muted-foreground">
                    <span className="tabular-nums">{formatDuration(clip.end - clip.start)}</span>
                    <span>·</span>
                    <span>{strings.project.score(clip.total)}</span>
                    {clip.reason ? (
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Info className="size-3" aria-label={strings.review.why} />
                        </TooltipTrigger>
                        <TooltipContent className="max-w-64">{clip.reason}</TooltipContent>
                      </Tooltip>
                    ) : null}
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {clip.flags.map((flag) => (
                      <Badge key={flag} variant="outline" className="text-[0.65rem]">
                        {strings.project.flags[flag] ?? flag}
                      </Badge>
                    ))}
                    {clip.stale ? <Badge className="text-[0.65rem]">{strings.review.stale}</Badge> : clip.edited ? <Badge variant="secondary" className="text-[0.65rem]">{strings.review.edited}</Badge> : null}
                  </div>
                </div>
                <div className="flex flex-col gap-1" onClick={(event) => event.stopPropagation()}>
                  <Button size="icon-xs" variant={clip.status === "kept" ? "default" : "ghost"} aria-label={strings.review.kept} aria-pressed={clip.status === "kept"} onClick={() => onStatus(clip.id, "kept")}>
                    <Check />
                  </Button>
                  <Button size="icon-xs" variant={discarded ? "destructive" : "ghost"} aria-label={strings.review.discarded} aria-pressed={discarded} onClick={() => onStatus(clip.id, "discarded")}>
                    <X />
                  </Button>
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </ScrollArea>
  );
}

export { ReviewClipList };
