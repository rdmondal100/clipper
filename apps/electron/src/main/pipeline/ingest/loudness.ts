import { createReadStream } from "node:fs";
import { open } from "node:fs/promises";
import { basename } from "node:path";

const WINDOW_SEC = 0.5;
const SILENCE_DBFS = -100; // below 16-bit's noise floor (about -96 dBFS); JSON can't hold -Infinity
const FULL_SCALE = 32768;
const WAVE_FORMAT_PCM = 1;
const WAVE_FORMAT_EXTENSIBLE = 0xfffe;

type LoudnessOptions = {
  signal: AbortSignal;
  onProgress?: (fraction: number) => void;
  chunkBytes?: number; // read size; tests use tiny ones to split samples across chunks
};

// walks the RIFF chunks (ffmpeg puts a LIST chunk before the data) to find where the samples are
async function readWavLayout(path: string) {
  const handle = await open(path, "r");
  try {
    const { size } = await handle.stat();
    const header = Buffer.alloc(12);
    await handle.read(header, 0, 12, 0);
    if (header.toString("ascii", 0, 4) !== "RIFF" || header.toString("ascii", 8, 12) !== "WAVE") {
      throw new Error(`${basename(path)} is not a WAV file`);
    }

    const chunk = Buffer.alloc(16);
    let sampleRate: number | undefined;
    for (let offset = 12; offset + 8 <= size; ) {
      await handle.read(chunk, 0, 8, offset);
      const id = chunk.toString("ascii", 0, 4);
      const length = chunk.readUInt32LE(4);
      if (id === "fmt ") {
        await handle.read(chunk, 0, 16, offset + 8);
        const tag = chunk.readUInt16LE(0);
        const pcm = tag === WAVE_FORMAT_PCM || tag === WAVE_FORMAT_EXTENSIBLE;
        if (!pcm || chunk.readUInt16LE(2) !== 1 || chunk.readUInt16LE(14) !== 16) {
          throw new Error(`${basename(path)} must be 16-bit mono PCM`);
        }
        sampleRate = chunk.readUInt32LE(4);
      }
      if (id === "data") {
        if (sampleRate === undefined) throw new Error(`${basename(path)} is not a WAV file: data before format`);
        const available = size - (offset + 8);
        // a writer that couldn't seek back leaves the size as a placeholder
        return { sampleRate, dataOffset: offset + 8, dataBytes: length > available ? available : length };
      }
      offset += 8 + length + (length % 2); // chunks are padded to an even size
    }
    throw new Error(`${basename(path)} is not a WAV file: no data chunk`);
  } finally {
    await handle.close();
  }
}

function toDbfs(meanSquare: number) {
  if (meanSquare <= 0) return SILENCE_DBFS;
  const db = 10 * Math.log10(meanSquare) - 20 * Math.log10(FULL_SCALE);
  return Math.max(SILENCE_DBFS, Math.round(db * 100) / 100);
}

// SPEC-030: RMS level in dBFS per 0.5 s window; R7: streamed, so a 6-hour WAV never sits in memory
async function computeLoudness(path: string, options: LoudnessOptions): Promise<number[]> {
  const { signal, onProgress } = options;
  signal.throwIfAborted();
  const { sampleRate, dataOffset, dataBytes } = await readWavLayout(path);
  if (dataBytes === 0) return [];

  const windowSamples = Math.max(1, Math.round(sampleRate * WINDOW_SEC));
  const dbfs: number[] = [];
  let sum = 0;
  let count = 0;
  function add(low: number, high: number) {
    const value = low | (high << 8);
    const sample = value >= 0x8000 ? value - 0x10000 : value;
    sum += sample * sample;
    count += 1;
    if (count === windowSamples) {
      dbfs.push(toDbfs(sum / count));
      sum = 0;
      count = 0;
    }
  }

  const stream = createReadStream(path, {
    start: dataOffset,
    end: dataOffset + dataBytes - 1,
    highWaterMark: options.chunkBytes ?? 1024 * 1024,
    signal,
  });
  let carry: number | undefined; // a sample's low byte left at the end of the previous chunk
  let read = 0;
  for await (const chunk of stream as AsyncIterable<Buffer>) {
    let index = 0;
    if (carry !== undefined && chunk.length > 0) {
      add(carry, chunk[0] ?? 0);
      carry = undefined;
      index = 1;
    }
    for (; index + 1 < chunk.length; index += 2) add(chunk[index] ?? 0, chunk[index + 1] ?? 0);
    if (index < chunk.length) carry = chunk[index];
    read += chunk.length;
    onProgress?.(read / dataBytes);
  }
  if (count > 0) dbfs.push(toDbfs(sum / count)); // the last, partial window
  return dbfs;
}

// window i always covers [i × 0.5 s, (i + 1) × 0.5 s) of the video, even when the audio ends early
function fitLength(dbfs: number[], count: number) {
  if (dbfs.length >= count) return dbfs.slice(0, count);
  return [...dbfs, ...Array.from({ length: count - dbfs.length }, () => SILENCE_DBFS)];
}

export { computeLoudness, fitLength, readWavLayout, SILENCE_DBFS, WINDOW_SEC };
export type { LoudnessOptions };
