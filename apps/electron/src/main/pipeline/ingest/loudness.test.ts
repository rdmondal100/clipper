import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { computeLoudness, fitLength, SILENCE_DBFS } from "./loudness";

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "clipper-loudness-"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

function u32(value: number) {
  const buffer = Buffer.alloc(4);
  buffer.writeUInt32LE(value);
  return buffer;
}

// a PCM WAV like ffmpeg writes it, optionally with a LIST chunk before the data
function wav(samples: Int16Array, options: { sampleRate?: number; channels?: number; bits?: number; list?: boolean } = {}) {
  const { sampleRate = 16000, channels = 1, bits = 16, list = false } = options;
  const fmt = Buffer.alloc(24);
  fmt.write("fmt ", 0, "ascii");
  fmt.writeUInt32LE(16, 4);
  fmt.writeUInt16LE(1, 8);
  fmt.writeUInt16LE(channels, 10);
  fmt.writeUInt32LE(sampleRate, 12);
  fmt.writeUInt32LE((sampleRate * channels * bits) / 8, 16);
  fmt.writeUInt16LE((channels * bits) / 8, 20);
  fmt.writeUInt16LE(bits, 22);
  // 15-byte LIST chunk: an odd size, so a pad byte follows it
  const listBody = Buffer.concat([Buffer.from("INFOISFT", "ascii"), u32(3), Buffer.from("odd", "ascii")]);
  const listChunk = list ? Buffer.concat([Buffer.from("LIST", "ascii"), u32(listBody.length), listBody, Buffer.alloc(1)]) : Buffer.alloc(0);
  const data = Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength);
  const dataHeader = Buffer.alloc(8);
  dataHeader.write("data", 0, "ascii");
  dataHeader.writeUInt32LE(data.length, 4);
  const body = Buffer.concat([Buffer.from("WAVE", "ascii"), fmt, listChunk, dataHeader, data]);
  const riff = Buffer.alloc(8);
  riff.write("RIFF", 0, "ascii");
  riff.writeUInt32LE(body.length, 4);
  return Buffer.concat([riff, body]);
}

function sine(seconds: number, amplitude: number, sampleRate = 16000) {
  const samples = new Int16Array(Math.round(seconds * sampleRate));
  for (let i = 0; i < samples.length; i += 1) samples[i] = Math.round(amplitude * 32767 * Math.sin((2 * Math.PI * 440 * i) / sampleRate));
  return samples;
}

async function loudnessOf(file: Buffer, options: { chunkBytes?: number } = {}) {
  const path = join(dir, "audio.wav");
  await writeFile(path, file);
  return computeLoudness(path, { signal: new AbortController().signal, ...options });
}

describe("computeLoudness (RMS dBFS per 0.5 s)", () => {
  it("measures a sine wave: RMS of amplitude A is A/√2", async () => {
    const dbfs = await loudnessOf(wav(sine(2, 0.5)));
    expect(dbfs).toHaveLength(4);
    for (const value of dbfs) expect(value).toBeCloseTo(20 * Math.log10(0.5 / Math.SQRT2), 1);
  });

  it("floors silence instead of writing -Infinity", async () => {
    expect(await loudnessOf(wav(new Int16Array(16000)))).toEqual([SILENCE_DBFS, SILENCE_DBFS]);
  });

  it("counts a partial last window: ceil(samples / 8000)", async () => {
    expect(await loudnessOf(wav(sine(1.6, 0.25)))).toHaveLength(4);
  });

  it("skips a LIST chunk and reads samples split across odd chunk boundaries", async () => {
    const samples = new Int16Array(16000);
    samples.fill(16384, 8000); // second window at half scale
    const whole = await loudnessOf(wav(samples, { list: true }), { chunkBytes: 7 });
    expect(whole[0]).toBe(SILENCE_DBFS);
    expect(whole[1]).toBeCloseTo(20 * Math.log10(0.5), 2);
  }, 30_000); // thousands of 7-byte reads: slow when the whole suite runs in parallel

  it("rejects a WAV that isn't 16-bit mono PCM", async () => {
    await expect(loudnessOf(wav(new Int16Array(32000), { channels: 2 }))).rejects.toThrow("16-bit mono PCM");
    await expect(loudnessOf(Buffer.from("not a wav file at all"))).rejects.toThrow("not a WAV file");
  });

  it("stops when the signal aborts", async () => {
    const path = join(dir, "audio.wav");
    await writeFile(path, wav(sine(2, 0.5)));
    await expect(computeLoudness(path, { signal: AbortSignal.abort() })).rejects.toMatchObject({ name: "AbortError" });
  });

  it("reports progress up to 1", async () => {
    const path = join(dir, "audio.wav");
    await writeFile(path, wav(sine(2, 0.5)));
    const seen: number[] = [];
    await computeLoudness(path, { signal: new AbortController().signal, chunkBytes: 4096, onProgress: (fraction) => seen.push(fraction) });
    expect(seen.length).toBeGreaterThan(1);
    expect(seen.at(-1)).toBe(1);
  });
});

describe("fitLength", () => {
  it("pads with silence or trims to the expected window count", () => {
    expect(fitLength([-10, -20], 4)).toEqual([-10, -20, SILENCE_DBFS, SILENCE_DBFS]);
    expect(fitLength([-10, -20, -30], 2)).toEqual([-10, -20]);
  });
});
