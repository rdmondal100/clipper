// SPEC-085: where the face reaction (webcam) goes in a gaming short. Shared, so render (main), the
// captions stage and the review preview (renderer) place the panels and captions the same way.

const FACECAM_PLACEMENTS = ["top", "bottom", "top-left", "top-right", "bottom-left", "bottom-right"] as const;
const FACECAM_CHOICES = [...FACECAM_PLACEMENTS, "none"] as const;

type FacecamPlacement = (typeof FACECAM_PLACEMENTS)[number];
type FacecamChoice = (typeof FACECAM_CHOICES)[number];
type Rect = { x: number; y: number; width: number; height: number };
type Output = { width: number; height: number; safeBottom: number };

const REFERENCE_HEIGHT = 1920; // the numbers below are for 1080×1920, scaled to the output
const STACK_CAM_HEIGHT = 640; // SPEC-080 R12
const BUBBLE = { width: 400, height: 300 };
const BUBBLE_SIDE = 40;
const BUBBLE_TOP = 180; // below the platforms' top UI
const BORDER = 4; // white frame drawn inside the bubble
const CAPTION_GAP = 40;
const STACK_ASPECT = 1080 / 640;
const BUBBLE_ASPECT = BUBBLE.width / BUBBLE.height;
const GAME_STACK_ASPECT = 1080 / 1280;

function isCorner(placement: FacecamPlacement) {
  return placement !== "top" && placement !== "bottom";
}

// R5: width / height of the cam crop for a placement
function camAspect(placement: FacecamPlacement) {
  return isCorner(placement) ? BUBBLE_ASPECT : STACK_ASPECT;
}

function even(value: number) {
  return Math.max(2, 2 * Math.round(value / 2));
}

// R6: cam and game rectangles in output pixels
function facecamPanels(placement: FacecamPlacement, out: Output): { cam: Rect; game: Rect } {
  const k = out.height / REFERENCE_HEIGHT;
  if (!isCorner(placement)) {
    const camHeight = even(STACK_CAM_HEIGHT * k);
    const gameHeight = out.height - camHeight;
    const cam = { x: 0, y: placement === "top" ? 0 : gameHeight, width: out.width, height: camHeight };
    const game = { x: 0, y: placement === "top" ? camHeight : 0, width: out.width, height: gameHeight };
    return { cam, game };
  }
  const width = even(BUBBLE.width * k);
  const height = even(BUBBLE.height * k);
  const side = Math.round(BUBBLE_SIDE * k);
  const x = placement.endsWith("left") ? side : out.width - side - width;
  const y = placement.startsWith("top") ? Math.round(BUBBLE_TOP * k) : out.height - out.safeBottom - height;
  return { cam: { x, y, width, height }, game: { x: 0, y: 0, width: out.width, height: out.height } };
}

type CaptionAnchor = { position: "bottom"; marginV: number } | { position: "top"; y: number } | { position: "seam" };

// R7 (and SPEC-080's split/facecam rules): where the caption block sits, in output pixels
function captionAnchor(layout: string | undefined, placement: FacecamPlacement | undefined, out: Output): CaptionAnchor {
  if (layout === "split") return { position: "seam" };
  if (layout !== "facecam") return { position: "bottom", marginV: out.safeBottom };
  const where = placement ?? "top";
  const { cam } = facecamPanels(where, out);
  const gap = Math.round(CAPTION_GAP * (out.height / REFERENCE_HEIGHT));
  if (where === "top") return { position: "top", y: cam.y + cam.height + gap };
  if (where === "bottom" || where === "bottom-left" || where === "bottom-right") return { position: "bottom", marginV: out.height - cam.y + gap };
  return { position: "bottom", marginV: out.safeBottom };
}

export { BORDER, camAspect, captionAnchor, FACECAM_CHOICES, FACECAM_PLACEMENTS, facecamPanels, GAME_STACK_ASPECT, isCorner };
export type { CaptionAnchor, FacecamChoice, FacecamPlacement, Rect };
