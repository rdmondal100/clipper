import { describe, expect, it } from "vitest";
import type { FixturePlan } from "./plan";
import { fixtureFfmpegArgs, hasVoice, renderTrack } from "./render";

function plan(overrides: Partial<FixturePlan> = {}): FixturePlan {
  return {
    language: "bn",
    name: "podcast",
    durationSec: 1,
    utterances: [
      { file: "x.wav", text: "আমি", start: 0.1, sec: 0.2, voice: "a", source: "native" },
      { file: "y.wav", text: "তুমি", start: 0.5, sec: 0.2, voice: "b", source: "native" },
    ],
    musicIntroSec: 0,
    noise: false,
    reference: { start: 0, end: 1, text: "আমি\nতুমি" },
    ...overrides,
  };
}

describe("renderTrack", () => {
  it("puts each voice's samples at their exact start and leaves silence elsewhere", () => {
    const ones = new Int16Array(3200).fill(1000);
    const a = renderTrack(plan(), "a", () => ones);
    expect(a.length).toBe(16000);
    expect(a[1599]).toBe(0);
    expect(a[1600]).toBe(1000);
    expect(a[1600 + 3199]).toBe(1000);
    expect(a[1600 + 3200]).toBe(0);
    expect(a[8000]).toBe(0); // voice b's sentence is not on track a
    expect(renderTrack(plan(), "b", () => ones)[8000]).toBe(1000);
  });

  it("cuts a sentence that would run past the end", () => {
    const long = new Int16Array(32000).fill(7);
    const track = renderTrack(plan({ utterances: [{ file: "x.wav", text: "x", start: 0.5, sec: 2, voice: "a", source: "native" }] }), "a", () => long);
    expect(track.length).toBe(16000);
    expect(track[15999]).toBe(7);
  });
});

describe("fixtureFfmpegArgs", () => {
  it("pitch-shifts voice b and mixes both", () => {
    const args = fixtureFfmpegArgs(plan(), { voiceA: "a.wav", voiceB: "b.wav", output: "out.mp4" });
    const graph = args[args.indexOf("-filter_complex") + 1];
    expect(graph).toContain("[1:a]asetrate=19040,aresample=16000,atempo=0.8403[b]");
    expect(graph).toContain("[0:a][b]amix=inputs=2");
    expect(args.slice(-1)).toEqual(["out.mp4"]);
    expect(args).toContain("2:v");
  });

  it("adds pink noise and a phone band for the noisy fixture", () => {
    const args = fixtureFfmpegArgs(plan({ noise: true }), { voiceA: "a.wav", output: "out.mp4" });
    expect(args.join(" ")).toContain("anoisesrc=color=pink");
    expect(args[args.indexOf("-filter_complex") + 1]).toContain("[0:a][1:a]amix=inputs=2:duration=first:normalize=0,highpass=f=300,lowpass=f=3400[out]");
  });

  it("adds a faded music intro for the lecture", () => {
    const args = fixtureFfmpegArgs(plan({ musicIntroSec: 25 }), { voiceA: "a.wav", output: "out.mp4" });
    expect(args.join(" ")).toContain(":d=25");
    expect(args[args.indexOf("-filter_complex") + 1]).toContain("[1:a]afade=t=in:d=2,afade=t=out:st=22:d=3[music]");
  });

  it("knows which voices a plan uses", () => {
    expect(hasVoice(plan(), "b")).toBe(true);
    expect(hasVoice(plan({ utterances: [] }), "a")).toBe(false);
  });
});
