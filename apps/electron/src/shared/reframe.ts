// SPEC-080: the crop path's position at a time. Shared, so render's sendcmd (main) and the review
// page's live preview (renderer, SPEC-150) move the crop exactly the same way.

type Keyframe = { t: number; x: number; cut?: true }; // x: crop left edge, source pixels; t: seconds into the clip

// crop left edge at time t: linear between keyframes, held at the ends, jumping at a cut (R4b)
function xAt(keyframes: readonly Keyframe[], t: number) {
  const after = keyframes.findIndex((key) => key.t >= t);
  if (after <= 0) return (keyframes[after === 0 ? 0 : keyframes.length - 1] as Keyframe).x;
  const a = keyframes[after - 1] as Keyframe;
  const b = keyframes[after] as Keyframe;
  if (b.cut) return t >= b.t ? b.x : a.x;
  return Math.round(a.x + ((b.x - a.x) * (t - a.t)) / (b.t - a.t));
}

export { xAt };
export type { Keyframe };
