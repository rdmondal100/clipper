// SPEC-080: choose the layout and turn face tracks into crop windows with smooth paths. Pure.
import { camAspect, GAME_STACK_ASPECT, isCorner } from "@shared/facecam";
import type { FacecamChoice, FacecamPlacement } from "@shared/facecam";
import { xAt } from "@shared/reframe";
import type { Keyframe } from "@shared/reframe";
import type { FaceSample } from "../../media/faces";
import { buildTracks, median, rankTracks } from "./tracks";
import type { Track } from "./tracks";

type Layout = "fill" | "split" | "fit-blur" | "facecam" | "gameplay";

type Crop = { width: number; height: number; y: number; keyframes: Keyframe[] };
// SPEC-085: placement is set for a gaming facecam; noCam when gaming found no webcam (R3)
type ReframePlan = { layout: Layout; crops: Crop[]; placement?: FacecamPlacement; noCam?: true };
type Box = { x: number; y: number; w: number; h: number }; // normalized to the source frame
type Gaming = { placement: FacecamChoice; box?: Box | undefined };
type Source = { width: number; height: number; durationSec: number };

const DEAD_ZONE = 0.2; // R3: the middle 40% of the crop, ±20% around its centre
const SETTLE = 0.05; // stop chasing once the face is this close to the centre
const SMOOTH_SEC = 0.6; // R4: critical damping time
const MAX_SPEED = 0.6; // R4: crop widths per second (25% lost a walking speaker, see SPEC-080 notes)
const LOST_SEC = 2; // R5
const STEPS_PER_SEC = 30; // R7
const SIMPLIFY_PX = 2; // R7
const MIN_PRESENCE = 0.3; // fewer faces than this → fit-blur
const SPLIT_PRESENCE = 0.6;
const SPLIT_FACE_AT = 0.4; // R8: face centre at 40% of the crop height

const even = (value: number) => Math.max(2, 2 * Math.floor(value / 2));
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

// a full-height 9:16 window (or full-width when the source is taller than 9:16)
function fillSize(source: Pick<Source, "width" | "height">) {
  return { width: even(Math.min(source.width, (source.height * 9) / 16)), height: even(Math.min(source.height, (source.width * 16) / 9)) };
}

function centredCrop(source: Pick<Source, "width" | "height">): Crop {
  const size = fillSize(source);
  return { ...size, y: Math.round((source.height - size.height) / 2), keyframes: [{ t: 0, x: Math.round((source.width - size.width) / 2) }] };
}

type FollowPoint = { t: number; cx: number; track: number };

// R2/R2b: per sample, the subject when visible, otherwise the largest visible face
function followTimeline(tracks: readonly Track[], subject: number): FollowPoint[] {
  const times = [...new Set(tracks.flatMap((track) => track.points.map((point) => point.t)))].sort((a, b) => a - b);
  return times.flatMap((t) => {
    const visible = tracks.flatMap((track, index) => track.points.filter((point) => point.t === t).map((point) => ({ point, index })));
    const chosen = visible.find((item) => item.index === subject) ?? [...visible].sort((a, b) => b.point.w * b.point.h - a.point.w * a.point.h)[0];
    return chosen ? [{ t, cx: chosen.point.cx, track: chosen.index }] : [];
  });
}

// the followed face at time t: interpolated within one person and a gap of at most LOST_SEC (R5)
function targetAt(points: readonly FollowPoint[], t: number): FollowPoint | undefined {
  let after = points.findIndex((point) => point.t >= t);
  if (after < 0) after = points.length;
  const before = points[after - 1];
  const next = points[after];
  if (next && next.t === t) return next;
  if (before && next && next.track === before.track && next.t - before.t <= LOST_SEC) {
    return { t, track: before.track, cx: before.cx + ((next.cx - before.cx) * (t - before.t)) / (next.t - before.t) };
  }
  if (before && t - before.t <= LOST_SEC) return before; // hold until the next sample shows who is there
  if (!before && next && next.t - t <= LOST_SEC) return next;
  return undefined;
}

// R7 on each stretch between cuts; a cut keyframe always stays
function simplifyWithCuts(points: readonly Keyframe[]): Keyframe[] {
  const result: Keyframe[] = [];
  let stretch: Keyframe[] = [];
  for (const point of points) {
    if (point.cut && stretch.length > 0) {
      result.push(...simplify(stretch));
      stretch = [];
    }
    stretch.push(point);
  }
  return [...result, ...simplify(stretch)];
}

// R7: drop points that linear interpolation between their neighbours reproduces within tolerance
function simplify(points: readonly Keyframe[]): Keyframe[] {
  if (points.length <= 2) return [...points];
  const kept: Keyframe[] = [points[0] as Keyframe];
  let anchor = 0;
  for (let index = 2; index < points.length; index += 1) {
    const start = points[anchor] as Keyframe;
    const end = points[index] as Keyframe;
    const fits = points.slice(anchor + 1, index).every((point) => {
      const expected = start.x + ((end.x - start.x) * (point.t - start.t)) / (end.t - start.t);
      return Math.abs(expected - point.x) <= SIMPLIFY_PX;
    });
    if (!fits) {
      anchor = index - 1;
      kept.push(points[anchor] as Keyframe);
    }
  }
  kept.push(points[points.length - 1] as Keyframe);
  return kept;
}

// R3–R7: a damped, speed-limited camera that ignores small moves, cuts when the shot changes
// to another person (R4b) and never leaves the frame
function followPath(tracks: readonly Track[], subject: number, source: Source): Crop {
  const size = fillSize(source);
  const half = size.width / 2;
  const low = half;
  const high = source.width - half;
  const timeline = followTimeline(tracks, subject);
  const fallback = { cx: median((tracks[subject]?.points ?? []).map((point) => point.cx)), track: subject }; // R5
  const target = (t: number) => {
    const point = targetAt(timeline, t) ?? fallback;
    return { x: clamp(point.cx * source.width, low, high), track: point.track };
  };
  const omega = 4 / SMOOTH_SEC;
  const maxSpeed = MAX_SPEED * size.width;
  const dt = 1 / STEPS_PER_SEC;
  const steps = Math.max(1, Math.ceil(source.durationSec * STEPS_PER_SEC));

  const first = target(0);
  let centre = first.x; // start on the face: no pan in the first frame
  let following = first.track;
  let velocity = 0;
  let chasing = false;
  const points: Keyframe[] = [];
  for (let step = 0; step <= steps; step += 1) {
    const t = Math.min(source.durationSec, step * dt);
    const { x: goal, track } = target(t);
    const time = Math.round(t * 1000) / 1000;
    if (track !== following) {
      following = track;
      // R4b: another person on screen far from the crop is a shot change: cut, don't pan across
      if (Math.abs(goal - centre) > DEAD_ZONE * size.width) {
        centre = goal;
        velocity = 0;
        chasing = false;
        points.push({ t: time, x: Math.round(centre - half), cut: true });
        continue;
      }
    }
    const offset = goal - centre;
    if (!chasing && Math.abs(offset) > DEAD_ZONE * size.width) chasing = true;
    if (chasing && Math.abs(offset) < SETTLE * size.width && Math.abs(velocity) < 0.05 * maxSpeed) chasing = false;
    const aim = chasing ? goal : centre;
    velocity += (omega * omega * (aim - centre) - 2 * omega * velocity) * dt;
    velocity = clamp(velocity, -maxSpeed, maxSpeed);
    centre += velocity * dt;
    if (centre < low || centre > high) {
      centre = clamp(centre, low, high);
      velocity = 0;
    }
    points.push({ t: time, x: Math.round(centre - half) });
  }
  return { ...size, y: Math.round((source.height - size.height) / 2), keyframes: simplifyWithCuts(points) };
}

// R8: half the frame wide (at most a full-height 9:8), face centre at 40% of the crop height
function splitCrop(track: Track, source: Source): Crop {
  const width = even(Math.min(source.width / 2, (source.height * 9) / 8));
  const height = even((width * 8) / 9);
  const cx = median(track.points.map((point) => point.cx)) * source.width;
  const cy = median(track.points.map((point) => point.cy)) * source.height;
  const x = Math.round(clamp(cx - width / 2, 0, source.width - width));
  const y = Math.round(clamp(cy - SPLIT_FACE_AT * height, 0, source.height - height));
  return { width, height, y, keyframes: [{ t: 0, x }] };
}

// two people too far apart for one 9:16 window, each there most of the time
function isSplit(first: Track | undefined, second: Track | undefined, sampleCount: number, source: Source) {
  if (!first || !second) return false;
  if (first.points.length < SPLIT_PRESENCE * sampleCount || second.points.length < SPLIT_PRESENCE * sampleCount) return false;
  const a = { cx: median(first.points.map((point) => point.cx)), w: median(first.points.map((point) => point.w)) };
  const b = { cx: median(second.points.map((point) => point.cx)), w: median(second.points.map((point) => point.w)) };
  const span = (Math.abs(a.cx - b.cx) + (a.w + b.w) / 2) * source.width;
  return span > fillSize(source).width;
}

// R11: a webcam overlay: the only lasting face, small, still and in a corner of the frame
function findFacecam(tracks: readonly Track[], sampleCount: number) {
  const lasting = tracks.filter((track) => track.points.length >= 0.3 * sampleCount);
  if (lasting.length !== 1) return undefined; // two people on screen: split or fill, not gaming
  return lasting.find((track) => {
    if (track.points.length < 0.5 * sampleCount) return false;
    const cx = track.points.map((point) => point.cx);
    const cy = track.points.map((point) => point.cy);
    const x = median(cx);
    const y = median(cy);
    const small = median(track.points.map((point) => point.w)) < 0.12;
    const edge = (x < 0.3 || x > 0.7) && (y < 0.3 || y > 0.62); // a corner, not a seated person off-centre
    const still = Math.max(...cx) - Math.min(...cx) < 0.03 * 2 && Math.max(...cy) - Math.min(...cy) < 0.03 * 2;
    return small && edge && still;
  });
}

// SPEC-085 R3: the user said it's a game stream, so any small, still, lasting face is the webcam
function findGamingCam(tracks: readonly Track[], sampleCount: number) {
  return tracks.find((track) => {
    if (track.points.length < 0.5 * sampleCount) return false;
    const cx = track.points.map((point) => point.cx);
    const cy = track.points.map((point) => point.cy);
    const small = median(track.points.map((point) => point.w)) < 0.15;
    const still = Math.max(...cx) - Math.min(...cx) < 0.03 * 2 && Math.max(...cy) - Math.min(...cy) < 0.03 * 2;
    return small && still;
  });
}

function staticCrop(width: number, height: number, cx: number, cy: number, source: Source): Crop {
  const x = Math.round(clamp(cx - width / 2, 0, source.width - width));
  const y = Math.round(clamp(cy - height / 2, 0, source.height - height));
  return { width, height, y, keyframes: [{ t: 0, x }] };
}

// SPEC-080 R12 / SPEC-085 R5: the panel's aspect, centred on the face, 3.4 face widths wide
function camFromFace(face: Track, aspect: number, source: Source): Crop {
  const faceWidth = median(face.points.map((point) => point.w)) * source.width;
  const width = even(Math.min(source.width, faceWidth * 3.4, source.height * aspect));
  const height = even(width / aspect);
  return staticCrop(width, height, median(face.points.map((point) => point.cx)) * source.width, median(face.points.map((point) => point.cy)) * source.height, source);
}

// SPEC-085 R5: the largest crop of the panel's aspect inside the box the user marked
function camFromBox(box: Box, aspect: number, source: Source): Crop {
  const width = even(Math.min(box.w * source.width, box.h * source.height * aspect));
  const height = even(width / aspect);
  return staticCrop(width, height, (box.x + box.w / 2) * source.width, (box.y + box.h / 2) * source.height, source);
}

// stacked: the lower panel's aspect at full height; corners: a full 9:16 frame under the bubble
function gameCrop(placement: FacecamPlacement, source: Source): Crop {
  if (isCorner(placement)) return centredCrop(source);
  const height = even(source.height);
  const width = even(Math.min(source.width, height * GAME_STACK_ASPECT));
  return { width, height, y: 0, keyframes: [{ t: 0, x: Math.round((source.width - width) / 2) }] };
}

// SPEC-085: the layout for the user's face reaction choice
function planGaming(samples: readonly FaceSample[], source: Source, gaming: Gaming): ReframePlan {
  const { placement, box } = gaming;
  if (placement === "none") return { layout: "gameplay", crops: [centredCrop(source)] }; // R4
  const aspect = camAspect(placement);
  if (box) return { layout: "facecam", placement, crops: [camFromBox(box, aspect, source), gameCrop(placement, source)] };
  const tracks = rankTracks(buildTracks(samples));
  const face = findFacecam(tracks, samples.length) ?? findGamingCam(tracks, samples.length);
  if (!face) return { layout: "gameplay", crops: [centredCrop(source)], noCam: true };
  return { layout: "facecam", placement, crops: [camFromFace(face, aspect, source), gameCrop(placement, source)] };
}

// the layout table plus each layout's crops
// `forced` is the review editor's layout override (SPEC-150 R8); split without two people becomes fill.
// `gaming` is SPEC-085's face reaction choice; Follow face / Two people / Whole frame win over it
function planReframe(samples: readonly FaceSample[], source: Source, forced?: Layout, gaming?: Gaming): ReframePlan {
  if (source.width / source.height <= 9 / 16 + 0.01) return { layout: "fill", crops: [centredCrop(source)] };
  if (forced === "fit-blur") return { layout: "fit-blur", crops: [] };
  if (gaming && (!forced || forced === "facecam" || forced === "gameplay")) return planGaming(samples, source, gaming);
  if (forced === "gameplay") return { layout: "gameplay", crops: [centredCrop(source)] };
  const withFaces = samples.filter((sample) => sample.faces.length > 0).length;
  if (!forced && (samples.length === 0 || withFaces < MIN_PRESENCE * samples.length)) return { layout: "fit-blur", crops: [] };
  const tracks = rankTracks(buildTracks(samples));
  // R13: a facecam wins in auto; forcing facecam without one falls back to fill
  if (!forced || forced === "facecam") {
    const facecam = findFacecam(tracks, samples.length);
    if (facecam) return { layout: "facecam", crops: [camFromFace(facecam, camAspect("top"), source), gameCrop("top", source)] };
  }
  if (forced === "facecam") forced = "fill";
  const [first, second] = tracks;
  const split = forced === "split" ? first !== undefined && second !== undefined : !forced && isSplit(first, second, samples.length, source);
  if (split && first && second) {
    const [left, right] = [first, second].sort((a, b) => median(a.points.map((point) => point.cx)) - median(b.points.map((point) => point.cx)));
    return { layout: "split", crops: [splitCrop(left as Track, source), splitCrop(right as Track, source)] };
  }
  return { layout: "fill", crops: [first ? followPath(tracks, 0, source) : centredCrop(source)] };
}

export { centredCrop, fillSize, MAX_SPEED, planReframe, simplify, xAt };
export type { Box, Crop, Gaming, Keyframe, Layout, ReframePlan, Source };
