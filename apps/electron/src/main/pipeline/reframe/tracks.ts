// SPEC-080 R1/R2: link per-sample faces into tracks and pick the subject. Pure.
import type { FaceSample } from "../../media/faces";

type TrackPoint = { t: number; cx: number; cy: number; w: number; h: number }; // normalized to the frame
type Track = { points: TrackPoint[] };

const MIN_IOU = 0.3;
const MAX_GAP_SEC = 1; // R1: a track survives a gap this long

function overlap(a: TrackPoint, b: TrackPoint) {
  const left = Math.max(a.cx - a.w / 2, b.cx - b.w / 2);
  const right = Math.min(a.cx + a.w / 2, b.cx + b.w / 2);
  const top = Math.max(a.cy - a.h / 2, b.cy - b.h / 2);
  const bottom = Math.min(a.cy + a.h / 2, b.cy + b.h / 2);
  const inter = Math.max(0, right - left) * Math.max(0, bottom - top);
  const union = a.w * a.h + b.w * b.h - inter;
  return union > 0 ? inter / union : 0;
}

// how well a face continues a track: IoU, or a near centre for a face that moved fast; 0 = not at all
function affinity(last: TrackPoint, face: TrackPoint) {
  const iou = overlap(last, face);
  if (iou >= MIN_IOU) return 1 + iou;
  const distance = Math.hypot(last.cx - face.cx, last.cy - face.cy);
  return distance < Math.max(last.w, face.w) / 2 ? 1 - distance : 0;
}

// R1: greedy, strongest faces first, each track takes at most one face per sample
function buildTracks(samples: readonly FaceSample[]): Track[] {
  const tracks: Track[] = [];
  for (const sample of samples) {
    const taken = new Set<Track>();
    const faces = [...sample.faces].sort((a, b) => b.score - a.score);
    for (const face of faces) {
      const point = { t: sample.t, cx: face.x + face.w / 2, cy: face.y + face.h / 2, w: face.w, h: face.h };
      let best: Track | undefined;
      let bestScore = 0;
      for (const track of tracks) {
        const last = track.points[track.points.length - 1];
        if (!last || taken.has(track) || sample.t - last.t > MAX_GAP_SEC + 1e-9) continue;
        const score = affinity(last, point);
        if (score > bestScore) {
          best = track;
          bestScore = score;
        }
      }
      if (best) best.points.push(point);
      else tracks.push((best = { points: [point] }));
      taken.add(best);
    }
  }
  return tracks;
}

function median(values: readonly number[]) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? (sorted[middle] ?? 0) : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
}

const medianArea = (track: Track) => median(track.points.map((point) => point.w * point.h));

// R2: most samples, then the larger median face
function rankTracks(tracks: readonly Track[]) {
  return [...tracks].sort((a, b) => b.points.length - a.points.length || medianArea(b) - medianArea(a));
}

export { buildTracks, median, rankTracks };
export type { Track, TrackPoint };
