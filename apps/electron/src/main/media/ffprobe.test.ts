import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseFrameRate, parseProbe } from "./ffprobe";

// real ffprobe 9.1 output (file name replaced), see fixtures/recorded/ffprobe
const RECORDED = join(import.meta.dirname, "..", "..", "..", "fixtures", "recorded", "ffprobe");

type Json = { streams: Record<string, unknown>[]; format: Record<string, unknown> };

function recorded(name: "landscape" | "portrait"): Json {
  return JSON.parse(readFileSync(join(RECORDED, `${name}.json`), "utf8")) as Json;
}

function withStreams(json: Json, streams: Record<string, unknown>[]): Json {
  return { ...json, streams };
}

describe("parseProbe", () => {
  it("reads a landscape video", () => {
    expect(parseProbe(recorded("landscape"))).toEqual({
      ok: true,
      info: {
        durationSec: 2,
        container: "mov,mp4,m4a,3gp,3g2,mj2",
        video: { streamIndex: 0, width: 1920, height: 1080, fps: 30000 / 1001, codec: "h264", rotation: 0 },
        audio: { streamIndex: 1, codec: "aac", sampleRate: 48000, channels: 2 },
      },
      frameRate: "30000/1001",
    });
  });

  it("reports a phone video's displayed size (R5)", () => {
    const result = parseProbe(recorded("portrait"));
    expect(result.ok && result.info.video).toMatchObject({ width: 1080, height: 1920, rotation: 270 });
  });

  it("swaps width and height for an old-style rotate tag too", () => {
    const json = recorded("landscape");
    const [video, audio] = json.streams;
    const result = parseProbe(withStreams(json, [{ ...video, tags: { rotate: "90" } }, audio ?? {}]));
    expect(result.ok && result.info.video).toMatchObject({ width: 1080, height: 1920, rotation: 270 });
  });

  it("rejects a video without sound (R1)", () => {
    const json = recorded("landscape");
    expect(parseProbe(withStreams(json, json.streams.slice(0, 1)))).toMatchObject({ ok: false, reason: "noAudio" });
  });

  it("treats a file with only sound or only cover art as unreadable", () => {
    const json = recorded("landscape");
    const [video, audio] = json.streams;
    expect(parseProbe(withStreams(json, [audio ?? {}]))).toMatchObject({ ok: false, reason: "unreadable" });
    const coverArt = { ...video, disposition: { default: 0, attached_pic: 1 } };
    expect(parseProbe(withStreams(json, [audio ?? {}, coverArt]))).toMatchObject({ ok: false, reason: "unreadable" });
  });

  it("prefers the default audio track over the first one", () => {
    const json = recorded("landscape");
    const [video, audio] = json.streams;
    const commentary = { ...audio, index: 1, channels: 1, disposition: { default: 0 } };
    const main = { ...audio, index: 2, channels: 2, disposition: { default: 1 } };
    const result = parseProbe(withStreams(json, [video ?? {}, commentary, main]));
    expect(result.ok && result.info.audio).toMatchObject({ streamIndex: 2, channels: 2 });
  });

  it("falls back to r_frame_rate when the average is unknown", () => {
    const json = recorded("landscape");
    const [video, audio] = json.streams;
    const result = parseProbe(withStreams(json, [{ ...video, avg_frame_rate: "0/0", r_frame_rate: "25/1" }, audio ?? {}]));
    expect(result.ok && result.frameRate).toBe("25/1");
  });

  it("treats garbage, a missing duration or a zero width as unreadable", () => {
    expect(parseProbe("not json")).toMatchObject({ ok: false, reason: "unreadable" });
    expect(parseProbe({ streams: [] })).toMatchObject({ ok: false, reason: "unreadable" });
    const json = recorded("landscape");
    expect(parseProbe({ ...json, format: { ...json.format, duration: undefined } })).toMatchObject({ ok: false, reason: "unreadable" });
    const [video, audio] = json.streams;
    expect(parseProbe(withStreams(json, [{ ...video, width: 0 }, audio ?? {}]))).toMatchObject({ ok: false, reason: "unreadable" });
  });
});

describe("parseFrameRate", () => {
  it("reads ffprobe's rationals and refuses empty ones", () => {
    expect(parseFrameRate("30000/1001")).toBeCloseTo(29.97, 2);
    expect(parseFrameRate("25")).toBe(25);
    expect(parseFrameRate("0/0")).toBeUndefined();
    expect(parseFrameRate(undefined)).toBeUndefined();
  });
});
