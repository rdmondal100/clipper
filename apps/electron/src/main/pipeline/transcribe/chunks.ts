import { WINDOW_SEC } from "../ingest/loudness";

type ChunkPlan = { index: number; start: number; end: number }; // index from 1, names NN.json

const MAX_CHUNK_SEC = 600; // R3: 10 minutes of 16 kHz mono is 19.2 MB, under the usual 25 MB upload cap
const SEARCH_SEC = 60;
const SPLIT_SEARCH_SEC = 30; // a 413 split looks this far either side of the middle
const SPLIT_MARGIN_SEC = 1;

// the middle of the quietest 0.5 s window whose middle lies in [from, to]; ties go to the one nearest `prefer`
function quietestPoint(dbfs: number[], from: number, to: number, prefer: number) {
  const first = Math.max(0, Math.ceil(from / WINDOW_SEC - 0.5));
  const last = Math.min(dbfs.length - 1, Math.floor(to / WINDOW_SEC - 0.5));
  if (last < first) return prefer; // no loudness there (a curve shorter than the audio)
  const middle = (index: number) => (index + 0.5) * WINDOW_SEC;
  let best = first;
  for (let index = first + 1; index <= last; index += 1) {
    const level = dbfs[index] ?? 0;
    const bestLevel = dbfs[best] ?? 0;
    if (level < bestLevel || (level === bestLevel && Math.abs(middle(index) - prefer) < Math.abs(middle(best) - prefer))) best = index;
  }
  return middle(best);
}

// R3: chunks of at most 10 minutes, each cut in the quietest window 9–10 minutes after the previous one
function planChunks(durationSec: number, dbfs: number[]): ChunkPlan[] {
  const chunks: ChunkPlan[] = [];
  let start = 0;
  while (durationSec - start > MAX_CHUNK_SEC) {
    const limit = start + MAX_CHUNK_SEC;
    const cut = quietestPoint(dbfs, limit - SEARCH_SEC, limit, limit);
    chunks.push({ index: chunks.length + 1, start, end: cut });
    start = cut;
  }
  chunks.push({ index: chunks.length + 1, start, end: durationSec });
  return chunks;
}

// SPEC-040 Errors (413): where to cut a piece in two, quietest near its middle
function splitPoint(dbfs: number[], start: number, end: number) {
  const middle = (start + end) / 2;
  const from = Math.max(start + SPLIT_MARGIN_SEC, middle - SPLIT_SEARCH_SEC);
  const to = Math.min(end - SPLIT_MARGIN_SEC, middle + SPLIT_SEARCH_SEC);
  return quietestPoint(dbfs, from, to, middle);
}

function chunkLabel(index: number) {
  return String(index).padStart(2, "0");
}

export { chunkLabel, MAX_CHUNK_SEC, planChunks, quietestPoint, splitPoint };
export type { ChunkPlan };
