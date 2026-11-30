import { useEffect, useRef, useState } from "react";
import { Download, RefreshCw, RotateCcw } from "lucide-react";
import { FACECAM_CHOICES } from "@shared/facecam";
import { LANGUAGES } from "@shared/languages";
import type { ClipDetail, ClipPatch, SettingsView } from "@shared/types";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { strings } from "../../lib/strings";

const SAVE_DELAY_MS = 400; // R1

type InspectorProps = {
  clip: ClipDetail;
  styles: SettingsView["captionStyles"];
  onPatch: (patch: ClipPatch) => void;
  onReset: () => void;
  onRerender: () => void;
  onExport: () => void;
  exportCount: number;
  rendering: boolean;
};

// SPEC-150 layout: right column. Caption pages are plain text boxes in the clip's language and font (R3, R4)
function Inspector({ clip, styles, onPatch, onReset, onRerender, onExport, exportCount, rendering }: InspectorProps) {
  const pageTexts = clip.pages.map((page) => page.lines.join("\n"));
  const [texts, setTexts] = useState(pageTexts);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const info = LANGUAGES[clip.language];

  // the saved text wins whenever the clip changes from outside (another clip, a trim, a reset)
  const key = `${clip.id}:${pageTexts.join("\u0000")}`;
  useEffect(() => {
    setTexts(key.split(":").slice(1).join(":").split("\u0000"));
  }, [key]);
  useEffect(() => () => clearTimeout(timer.current), []);

  function edit(index: number, value: string) {
    const next = texts.map((text, position) => (position === index ? value : text));
    setTexts(next);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => onPatch({ pageTexts: next }), SAVE_DELAY_MS);
  }

  const split = clip.layout === "split" && clip.reframe && clip.reframe.layout !== "split";
  // SPEC-085 R10: for gaming projects, or a clip already showing a webcam or gameplay layout
  const showFacecam = clip.gaming || clip.facecamPlacement !== "project" || clip.reframe?.layout === "facecam" || clip.reframe?.layout === "gameplay";
  return (
    <div className="flex h-full min-h-0 flex-col gap-4">
      <div className="flex flex-col gap-2">
        <Label htmlFor="clip-style">{strings.review.style}</Label>
        <Select value={clip.captionStyle.id} onValueChange={(captionStyle) => onPatch({ captionStyle })}>
          <SelectTrigger id="clip-style" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {styles.map((style) => (
              <SelectItem key={style.id} value={style.id}>
                {style.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="flex flex-col gap-2">
        <Label htmlFor="clip-layout">{strings.review.layout}</Label>
        {/* a select, not a button row: five labels don't fit the inspector at 1366×768 */}
        <Select value={clip.layout} onValueChange={(layout) => onPatch({ layout: layout as ClipDetail["layout"] })}>
          <SelectTrigger id="clip-layout" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {(["auto", "fill", "split", "fit-blur", "facecam"] as const).map((layout) => (
              <SelectItem key={layout} value={layout}>
                {strings.review.layouts[layout]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {split ? <p className="text-xs text-muted-foreground">{strings.review.splitFallback}</p> : null}
      </div>

      {showFacecam ? (
        <div className="flex flex-col gap-2">
          <Label htmlFor="clip-facecam">{strings.facecam.title}</Label>
          <Select value={clip.facecamPlacement} onValueChange={(value) => onPatch({ facecamPlacement: value as ClipDetail["facecamPlacement"] })}>
            <SelectTrigger id="clip-facecam" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="project">{strings.facecam.projectDefault}</SelectItem>
              {FACECAM_CHOICES.map((choice) => (
                <SelectItem key={choice} value={choice}>
                  {strings.facecam.placements[choice]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ) : null}

      <div className="flex min-h-0 flex-1 flex-col gap-2">
        <div>
          <Label>{strings.review.captions}</Label>
          <p className="text-xs text-muted-foreground">{strings.review.captionsHint}</p>
        </div>
        <ScrollArea className="min-h-0 flex-1 pr-3">
          <div className="flex flex-col gap-2">
            {texts.map((text, index) => (
              <Textarea
                key={index}
                lang={clip.language}
                aria-label={strings.review.page(index + 1)}
                value={text}
                rows={2}
                onChange={(event) => edit(index, event.target.value)}
                className="min-h-0 resize-none text-base"
                style={{ fontFamily: `"${info.captionFont.family}", sans-serif` }}
              />
            ))}
          </div>
        </ScrollArea>
      </div>

      <div className="flex flex-col gap-2 border-t pt-3">
        <div className="flex gap-2">
          <Button variant="outline" size="sm" className="flex-1" onClick={onReset} disabled={!clip.edited}>
            <RotateCcw />
            {strings.review.reset}
          </Button>
          <Button variant={clip.stale ? "default" : "outline"} size="sm" className="flex-1" onClick={onRerender} disabled={rendering}>
            <RefreshCw className={rendering ? "animate-spin" : undefined} />
            {rendering ? strings.review.rerendering : strings.review.rerender}
          </Button>
        </div>
        <Button onClick={onExport} disabled={exportCount === 0}>
          <Download />
          {strings.review.exportSelected(exportCount)}
        </Button>
      </div>
    </div>
  );
}

export { Inspector };
