import { describe, expect, it } from "vitest";
import { decodeMonoWav, normalizeSpeech, speechLevel } from "./wav";

function wav(tag: number, bits: number, data: Buffer, channels = 1) {
  const fmt = Buffer.alloc(24);
  fmt.write("fmt ", 0, "ascii");
  fmt.writeUInt32LE(16, 4);
  fmt.writeUInt16LE(tag, 8);
  fmt.writeUInt16LE(channels, 10);
  fmt.writeUInt32LE(16000, 12);
  fmt.writeUInt32LE((16000 * bits) / 8, 16);
  fmt.writeUInt16LE(bits / 8, 20);
  fmt.writeUInt16LE(bits, 22);
  const list = Buffer.from("LIST\u0004\u0000\u0000\u0000abcd", "latin1"); // a chunk before data, as ffmpeg writes
  const head = Buffer.alloc(8);
  head.write("data", 0, "ascii");
  head.writeUInt32LE(data.length, 4);
  const riff = Buffer.alloc(12);
  riff.write("RIFF", 0, "ascii");
  riff.writeUInt32LE(4 + fmt.length + list.length + head.length + data.length, 4);
  riff.write("WAVE", 8, "ascii");
  return Buffer.concat([riff, fmt, list, head, data]);
}

describe("decodeMonoWav", () => {
  it("converts 32-bit float to 16-bit and clips past full scale", () => {
    const data = Buffer.alloc(16);
    [0, 0.5, -1, 1.5].forEach((value, index) => data.writeFloatLE(value, index * 4));
    expect(decodeMonoWav(wav(3, 32, data))).toEqual({ sampleRate: 16000, samples: new Int16Array([0, 16384, -32767, 32767]) });
  });

  it("reads 16-bit PCM as is", () => {
    const data = Buffer.alloc(4);
    data.writeInt16LE(-5, 0);
    data.writeInt16LE(1234, 2);
    expect(decodeMonoWav(wav(1, 16, data)).samples).toEqual(new Int16Array([-5, 1234]));
  });

  it("rejects stereo and other formats", () => {
    expect(() => decodeMonoWav(wav(1, 16, Buffer.alloc(4), 2))).toThrow(/mono/);
    expect(() => decodeMonoWav(wav(1, 24, Buffer.alloc(6)))).toThrow(/unsupported/);
    expect(() => decodeMonoWav(Buffer.from("nope"))).toThrow(/not a WAV/);
  });
});

function sine(seconds: number, amplitude: number) {
  return Int16Array.from({ length: seconds * 16000 }, (_value, index) => Math.round(amplitude * Math.sin((2 * Math.PI * 220 * index) / 16000)));
}

describe("normalizeSpeech", () => {
  it("brings quiet speech up to the target level", () => {
    const quiet = sine(1, 32768 * 10 ** (-60 / 20) * Math.SQRT2); // -60 dBFS RMS
    expect(speechLevel(quiet)).toBeCloseTo(-60, 0);
    expect(speechLevel(normalizeSpeech(quiet, -20))).toBeCloseTo(-20, 0);
  });

  it("ignores pauses when measuring the level", () => {
    const withPause = new Int16Array(32000);
    withPause.set(sine(1, 3000));
    expect(speechLevel(withPause)).toBeCloseTo(speechLevel(sine(1, 3000)), 1);
  });

  it("never pushes a peak past -1 dBFS", () => {
    const spiky = sine(1, 300);
    spiky[100] = 30000;
    const out = normalizeSpeech(spiky, -10);
    expect(Math.max(...out.map(Math.abs))).toBeLessThanOrEqual(Math.round(32767 * 10 ** (-1 / 20)));
  });

  it("leaves silence alone", () => {
    expect(normalizeSpeech(new Int16Array(800), -20)).toEqual(new Int16Array(800));
  });
});
