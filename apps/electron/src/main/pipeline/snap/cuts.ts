// SPEC-070 R6/R6b/R6c: keep a clip from opening or closing on a flash of another shot. Pure.

const CUT_REACH_SEC = 0.3; // R6: how far inside an edge a cut may be and still move it
const SEARCH_SEC = 3; // R6: detection window on each side of an edge

type ClipEdges = { start: number; end: number };
type Bounds = { firstWordStart: number; lastWordEnd: number; minSec: number };

const round3 = (value: number) => Math.round(value * 1000) / 1000;

// R6: the start moves forward to a cut just inside it; R6b: the end moves back to one just inside it
function applySceneCuts(edges: ClipEdges, cuts: readonly number[], bounds: Bounds): ClipEdges {
  let { start, end } = edges;
  const startCut = cuts
    .filter((cut) => cut > start && cut - start <= CUT_REACH_SEC && cut <= bounds.firstWordStart) // never into the first word
    .sort((a, b) => b - a)[0]; // the last one: no frame of an earlier shot remains
  if (startCut !== undefined && end - startCut >= bounds.minSec) start = startCut; // R6c

  const endCut = cuts
    .filter((cut) => cut < end && end - cut <= CUT_REACH_SEC && cut >= bounds.lastWordEnd)
    .sort((a, b) => a - b)[0];
  if (endCut !== undefined && endCut - start >= bounds.minSec) end = endCut;
  return { start: round3(start), end: round3(end) };
}

// the windows worth scanning for one clip: ±3 s around each edge (R6)
function cutWindows(edges: ClipEdges, durationSec: number) {
  const window = (at: number) => ({ start: Math.max(0, at - SEARCH_SEC), end: Math.min(durationSec, at + SEARCH_SEC) });
  return [window(edges.start), window(edges.end)];
}

export { applySceneCuts, CUT_REACH_SEC, cutWindows };
export type { ClipEdges };
