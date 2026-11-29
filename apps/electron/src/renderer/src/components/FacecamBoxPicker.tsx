import { useEffect, useRef, useState, type PointerEvent } from "react";
import { ImageOff, LoaderCircle, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { boxFromPoints, isBigEnough, moveBox, resizeBox, toUnit } from "../lib/box";
import type { Box, Point } from "../lib/box";
import { api } from "../lib/api";
import { strings } from "../lib/strings";

const FRAME_AT = [0.2, 0.4, 0.6, 0.8]; // R12: "Another frame" walks through the video

type Drag = { mode: "draw" | "move" | "resize"; start: Point; origin?: Box };
type Frame = { dataUrl: string; width: number; height: number };

// SPEC-085 R3/R12: a still of the video with a box the user draws, moves and resizes over the webcam
function FacecamBoxPicker({ sourcePath, box, onChange }: { sourcePath: string; box: Box | undefined; onChange: (box: Box) => void }) {
  const [frameIndex, setFrameIndex] = useState(0);
  const [frame, setFrame] = useState<Frame>();
  const [error, setError] = useState<string>();
  const [draft, setDraft] = useState<Box>();
  const [tooSmall, setTooSmall] = useState(false);
  const area = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | undefined>(undefined);

  useEffect(() => {
    let current = true;
    setFrame(undefined);
    setError(undefined);
    void api.invoke("media:frame", { sourcePath, at: FRAME_AT[frameIndex] ?? 0.2 }).then((result) => {
      if (!current) return;
      if (result.ok) setFrame({ dataUrl: result.dataUrl, width: result.width, height: result.height });
      else setError(result.message);
    });
    return () => {
      current = false;
    };
  }, [sourcePath, frameIndex]);

  function point(event: PointerEvent) {
    const rect = area.current?.getBoundingClientRect();
    return rect ? toUnit(event.clientX, event.clientY, rect) : { x: 0, y: 0 };
  }

  function down(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const start = point(event);
    const handle = (event.target as HTMLElement).dataset.handle;
    const inside = box && start.x >= box.x && start.x <= box.x + box.w && start.y >= box.y && start.y <= box.y + box.h;
    drag.current = handle && box ? { mode: "resize", start, origin: box } : inside ? { mode: "move", start, origin: box } : { mode: "draw", start };
    setTooSmall(false);
  }

  function move(event: PointerEvent<HTMLDivElement>) {
    const current = drag.current;
    if (!current) return;
    const at = point(event);
    if (current.mode === "draw") setDraft(boxFromPoints(current.start, at));
    else if (current.mode === "move" && current.origin) setDraft(moveBox(current.origin, at.x - current.start.x, at.y - current.start.y));
    else if (current.origin) setDraft(resizeBox(current.origin, at));
  }

  function up() {
    const result = draft;
    drag.current = undefined;
    setDraft(undefined);
    if (!result) return;
    if (isBigEnough(result)) onChange(result);
    else setTooSmall(true);
  }

  const shown = draft ?? box;
  return (
    <div className="flex flex-col gap-2">
      <p className="text-xs text-muted-foreground">{strings.facecam.manualHint}</p>
      <div
        ref={area}
        className="relative w-full touch-none overflow-hidden rounded-lg border bg-muted select-none"
        style={{ aspectRatio: frame ? `${frame.width} / ${frame.height}` : "16 / 9", cursor: "crosshair" }}
        onPointerDown={frame ? down : undefined}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
      >
        {frame ? <img src={frame.dataUrl} alt="" draggable={false} className="absolute inset-0 size-full object-fill" /> : null}
        {!frame && !error ? (
          <div className="absolute inset-0 flex items-center justify-center gap-2 text-sm text-muted-foreground">
            <LoaderCircle className="size-4 animate-spin" />
            {strings.facecam.loading}
          </div>
        ) : null}
        {error ? (
          <div className="absolute inset-0 flex items-center justify-center gap-2 text-sm text-destructive">
            <ImageOff className="size-4" />
            {error}
          </div>
        ) : null}
        {frame && shown ? (
          <div
            className="absolute cursor-move border-2 border-primary bg-primary/15 shadow-[0_0_0_9999px_rgb(0_0_0/0.35)]"
            style={{ left: `${shown.x * 100}%`, top: `${shown.y * 100}%`, width: `${shown.w * 100}%`, height: `${shown.h * 100}%` }}
          >
            <span data-handle="resize" className="absolute -right-1.5 -bottom-1.5 size-3 cursor-nwse-resize rounded-sm border-2 border-background bg-primary" />
          </div>
        ) : null}
      </div>
      <div className="flex items-center gap-3">
        <Button variant="outline" size="sm" onClick={() => setFrameIndex((index) => (index + 1) % FRAME_AT.length)}>
          <RefreshCw />
          {strings.facecam.anotherFrame}
        </Button>
        {tooSmall ? <span className="text-xs text-destructive">{strings.facecam.tooSmall}</span> : box ? <span className="text-xs text-muted-foreground">{strings.facecam.marked}</span> : null}
      </div>
    </div>
  );
}

export { FacecamBoxPicker };
