import { useRef, useState, type MouseEvent, type PointerEvent } from "react";
import { snapTrim } from "@shared/trim";
import type { ClipDetail } from "@shared/types";
import { cn } from "@/lib/utils";
import { strings } from "../../lib/strings";

type TrimBarProps = {
  clip: ClipDetail;
  time: number; // playhead, source timeline
  onTrim: (edges: { start: number; end: number }) => void;
  onSeek: (time: number) => void;
};

const HEIGHT = 72;
const FLOOR_DB = -60;

// SPEC-150 R2: the loudness of ±10 s around the clip, word ticks, and edges that snap to word gaps
function TrimBar({ clip, time, onTrim, onSeek }: TrimBarProps) {
  const ref = useRef<SVGSVGElement>(null);
  const [drag, setDrag] = useState<{ edge: "start" | "end"; start: number; end: number; reason?: string }>();
  const { waveform } = clip;
  const from = waveform.start;
  const to = waveform.start + waveform.dbfs.length * waveform.windowSec;
  const span = Math.max(1, to - from);
  const UNITS = 1000; // viewBox width; stretched to the element
  const toX = (t: number) => ((t - from) / span) * UNITS;
  const start = drag?.start ?? clip.start;
  const end = drag?.end ?? clip.end;

  function timeAt(event: MouseEvent | PointerEvent) {
    const box = ref.current?.getBoundingClientRect();
    if (!box) return from;
    return from + ((event.clientX - box.left) / box.width) * span;
  }

  function begin(edge: "start" | "end", event: PointerEvent) {
    event.stopPropagation();
    (event.target as Element).setPointerCapture(event.pointerId);
    setDrag({ edge, start: clip.start, end: clip.end });
  }

  function move(event: PointerEvent) {
    if (!drag) return;
    const snapped = snapTrim(clip.nearbyWords, { start: drag.start, end: drag.end }, { edge: drag.edge, t: timeAt(event) }, clip.limits);
    const reason = snapped.ok ? undefined : snapped.reason === "too-short" ? strings.review.tooShort(clip.limits.minSec) : strings.review.tooLong(clip.limits.maxSec);
    setDrag({ edge: drag.edge, start: snapped.start, end: snapped.end, ...(reason ? { reason } : {}) });
  }

  function finish() {
    if (drag && (drag.start !== clip.start || drag.end !== clip.end)) onTrim({ start: drag.start, end: drag.end });
    setDrag(undefined);
  }

  const handle = (edge: "start" | "end", at: number) => (
    <rect
      x={toX(at) - (edge === "start" ? 6 : 0)}
      y={0}
      width={6}
      height={HEIGHT}
      rx={2}
      className="cursor-ew-resize fill-primary"
      onPointerDown={(event) => begin(edge, event)}
      role="slider"
      aria-label={edge === "start" ? "Clip start" : "Clip end"}
      aria-valuenow={Math.round(at * 10) / 10}
    />
  );

  return (
    <div className="flex flex-col gap-1.5">
      <svg
        ref={ref}
        viewBox={`0 0 ${UNITS} ${HEIGHT}`}
        preserveAspectRatio="none"
        className="h-[72px] w-full touch-none select-none rounded-md bg-muted"
        onPointerMove={move}
        onPointerUp={finish}
        onPointerCancel={() => setDrag(undefined)}
        onClick={(event) => !drag && onSeek(timeAt(event))}
      >
        {waveform.dbfs.map((db, index) => {
          const level = Math.max(0, Math.min(1, (db - FLOOR_DB) / -FLOOR_DB));
          const t = from + index * waveform.windowSec;
          const inside = t >= start && t < end;
          return (
            <rect
              key={index}
              x={toX(t)}
              y={(HEIGHT * (1 - level)) / 2}
              width={(waveform.windowSec / span) * UNITS * 0.7}
              height={Math.max(1, HEIGHT * level)}
              className={inside ? "fill-primary/60" : "fill-muted-foreground/30"}
            />
          );
        })}
        {clip.nearbyWords.map((word, index) => (
          <line key={index} x1={toX(word.s)} x2={toX(word.s)} y1={HEIGHT - 8} y2={HEIGHT} className="stroke-foreground/30" />
        ))}
        <rect x={toX(start)} y={0} width={Math.max(0, toX(end) - toX(start))} height={HEIGHT} className="fill-primary/10" />
        {handle("start", start)}
        {handle("end", end)}
        <line x1={toX(time)} x2={toX(time)} y1={0} y2={HEIGHT} className="stroke-foreground" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
      </svg>
      <div className="flex justify-between text-xs text-muted-foreground tabular-nums">
        <span>{strings.review.trimHint}</span>
        <span className={cn(drag?.reason && "text-destructive")}>{drag?.reason ?? `${(end - start).toFixed(1)} s`}</span>
      </div>
    </div>
  );
}

export { TrimBar };
