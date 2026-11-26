import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readWavLayout } from "../ingest/loudness";
import { sliceWav, wavHeader } from "./wav";

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "clipper-wav-"));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

// sample i holds the value i, so a slice shows exactly which samples it got
async function numberedWav(name: string, samples: number, options: { sampleRate?: number; list?: boolean } = {}) {
  const sampleRate = options.sampleRate ?? 100;
  const data = Buffer.alloc(samples * 2);
  for (let index = 0; index < samples; index += 1) data.writeInt16LE(index, index * 2);
  const header = wavHeader(sampleRate, data.length);
  // ffmpeg writes a LIST chunk between fmt and data
  const list = options.list ? Buffer.concat([Buffer.from("LIST"), Buffer.from([4, 0, 0, 0]), Buffer.from("INFO")]) : Buffer.alloc(0);
  const path = join(root, name);
  await writeFile(path, Buffer.concat([header.subarray(0, 36), list, header.subarray(36), data]));
  return path;
}

async function samplesOf(path: string) {
  const layout = await readWavLayout(path);
  const bytes = await readFile(path);
  const values: number[] = [];
  for (let offset = layout.dataOffset; offset < layout.dataOffset + layout.dataBytes; offset += 2) values.push(bytes.readInt16LE(offset));
  return { layout, values };
}

describe("sliceWav", () => {
  it("copies exactly the samples of [start, end) into a valid mono 16-bit WAV", async () => {
    const source = await numberedWav("a.wav", 1000, { list: true });
    const dest = join(root, "01.wav.tmp");
    await sliceWav(source, dest, { startSec: 2.5, endSec: 3, signal: new AbortController().signal });
    const { layout, values } = await samplesOf(dest);
    expect(layout).toMatchObject({ sampleRate: 100, dataBytes: 100 });
    expect(values).toEqual(Array.from({ length: 50 }, (_value, index) => 250 + index));
  });

  it("stops at the end of the audio when the range runs past it", async () => {
    const source = await numberedWav("b.wav", 300);
    const dest = join(root, "02.wav.tmp");
    await sliceWav(source, dest, { startSec: 2, endSec: 9, signal: new AbortController().signal });
    expect((await samplesOf(dest)).values).toEqual(Array.from({ length: 100 }, (_value, index) => 200 + index));
  });

  it("writes a header-only WAV for a range after the end", async () => {
    const source = await numberedWav("c.wav", 100);
    const dest = join(root, "03.wav.tmp");
    await sliceWav(source, dest, { startSec: 5, endSec: 6, signal: new AbortController().signal });
    expect((await samplesOf(dest)).layout.dataBytes).toBe(0);
  });

  it("rejects when cancelled", async () => {
    const source = await numberedWav("d.wav", 100);
    await expect(sliceWav(source, join(root, "x.wav.tmp"), { startSec: 0, endSec: 1, signal: AbortSignal.abort() })).rejects.toMatchObject({ name: "AbortError" });
  });
});
