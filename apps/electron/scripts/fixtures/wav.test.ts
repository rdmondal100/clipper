import { describe, expect, it } from "vitest";
import { decodeMonoWav } from "./wav";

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
