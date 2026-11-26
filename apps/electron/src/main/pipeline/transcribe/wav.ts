import { createReadStream, createWriteStream } from "node:fs";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { readWavLayout } from "../ingest/loudness";

const BYTES_PER_SAMPLE = 2; // ingest writes 16-bit mono

// a plain 44-byte header for 16-bit mono PCM
function wavHeader(sampleRate: number, dataBytes: number) {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + dataBytes, 4);
  header.write("WAVE", 8, "ascii");
  header.write("fmt ", 12, "ascii");
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * BYTES_PER_SAMPLE, 28);
  header.writeUInt16LE(BYTES_PER_SAMPLE, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36, "ascii");
  header.writeUInt32LE(dataBytes, 40);
  return header;
}

// R3: copies [startSec, endSec) of the 16 kHz WAV into its own WAV, streamed (a chunk is ~19 MB)
async function sliceWav(source: string, dest: string, range: { startSec: number; endSec: number; signal: AbortSignal }) {
  const { sampleRate, dataOffset, dataBytes } = await readWavLayout(source);
  const toByte = (sec: number) => Math.min(dataBytes, Math.max(0, Math.round(sec * sampleRate)) * BYTES_PER_SAMPLE);
  const from = toByte(range.startSec);
  const length = Math.max(0, toByte(range.endSec) - from);

  async function* parts() {
    yield wavHeader(sampleRate, length);
    if (length > 0) yield* createReadStream(source, { start: dataOffset + from, end: dataOffset + from + length - 1 });
  }
  await pipeline(Readable.from(parts()), createWriteStream(dest), { signal: range.signal });
}

export { sliceWav, wavHeader };
