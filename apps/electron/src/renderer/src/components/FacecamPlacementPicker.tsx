import { FACECAM_CHOICES, facecamPanels } from "@shared/facecam";
import type { FacecamChoice } from "@shared/facecam";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { strings } from "../lib/strings";

const OUT = { width: 1080, height: 1920, safeBottom: 420 };

// a tiny 9:16 short with the webcam (primary) and the gameplay (muted), drawn from the real geometry
function PlacementIcon({ placement }: { placement: FacecamChoice }) {
  const panels = placement === "none" ? undefined : facecamPanels(placement, OUT);
  const style = (rect: { x: number; y: number; width: number; height: number }) => ({
    left: `${(rect.x / OUT.width) * 100}%`,
    top: `${(rect.y / OUT.height) * 100}%`,
    width: `${(rect.width / OUT.width) * 100}%`,
    height: `${(rect.height / OUT.height) * 100}%`,
  });
  return (
    <span aria-hidden className="relative block h-12 w-[27px] overflow-hidden rounded-sm border border-border bg-muted-foreground/25">
      {panels ? (
        <>
          <span className="absolute bg-muted-foreground/25" style={style(panels.game)} />
          <span className="absolute rounded-[2px] bg-primary" style={style(panels.cam)} />
        </>
      ) : null}
    </span>
  );
}

// SPEC-085 R1/R10: the seven face reaction choices, plus "Project default" in the review editor
function FacecamPlacementPicker({
  value,
  onChange,
  withProjectDefault = false,
}: {
  value: FacecamChoice | "project";
  onChange: (value: FacecamChoice | "project") => void;
  withProjectDefault?: boolean;
}) {
  return (
    <ToggleGroup
      type="single"
      variant="outline"
      spacing={2}
      value={value}
      onValueChange={(next) => next && onChange(next as FacecamChoice | "project")}
      className="flex w-full flex-wrap"
      aria-label={strings.facecam.title}
    >
      {withProjectDefault ? (
        <ToggleGroupItem value="project" className="h-auto px-3 py-2 text-xs data-[state=on]:border-primary data-[state=on]:bg-primary/10">
          {strings.facecam.projectDefault}
        </ToggleGroupItem>
      ) : null}
      {FACECAM_CHOICES.map((choice) => (
        <ToggleGroupItem
          key={choice}
          value={choice}
          title={strings.facecam.placements[choice]}
          className="h-auto flex-col gap-1.5 px-2.5 py-2 text-xs data-[state=on]:border-primary data-[state=on]:bg-primary/10"
        >
          <PlacementIcon placement={choice} />
          {strings.facecam.placements[choice]}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

export { FacecamPlacementPicker };
