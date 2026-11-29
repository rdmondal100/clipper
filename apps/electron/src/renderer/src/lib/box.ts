// SPEC-085: the webcam box the user drags on a frame, kept normalized (0–1) to the picture

type Box = { x: number; y: number; w: number; h: number };
type Point = { x: number; y: number };

const MIN_SIZE = 0.02; // Errors: smaller boxes are refused

const unit = (value: number) => Math.min(1, Math.max(0, value));

// a pointer position inside an element, as 0–1 of its size
function toUnit(clientX: number, clientY: number, rect: { left: number; top: number; width: number; height: number }): Point {
  return { x: unit((clientX - rect.left) / rect.width), y: unit((clientY - rect.top) / rect.height) };
}

// the box between two corners, whichever way the user dragged
function boxFromPoints(a: Point, b: Point): Box {
  const x = Math.min(unit(a.x), unit(b.x));
  const y = Math.min(unit(a.y), unit(b.y));
  return { x, y, w: Math.max(unit(a.x), unit(b.x)) - x, h: Math.max(unit(a.y), unit(b.y)) - y };
}

// moved by (dx, dy), stopping at the edges without changing size
function moveBox(box: Box, dx: number, dy: number): Box {
  return { ...box, x: Math.min(1 - box.w, Math.max(0, box.x + dx)), y: Math.min(1 - box.h, Math.max(0, box.y + dy)) };
}

// the bottom-right corner dragged to a point; the top-left corner stays
function resizeBox(box: Box, corner: Point): Box {
  return boxFromPoints({ x: box.x, y: box.y }, corner);
}

function isBigEnough(box: Box) {
  return box.w >= MIN_SIZE && box.h >= MIN_SIZE;
}

export { boxFromPoints, isBigEnough, moveBox, resizeBox, toUnit };
export type { Box, Point };
