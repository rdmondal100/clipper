import { describe, expect, it } from "vitest";
import { createProgressReader, isDiskFull } from "./ffmpeg";

describe("createProgressReader (R4: out_time_us ÷ duration)", () => {
  it("turns -progress lines into a 0..1 fraction", () => {
    const seen: number[] = [];
    const read = createProgressReader(60, (fraction) => seen.push(fraction));
    for (const line of ["frame=10", "out_time_us=N/A", "out_time_us=15000000", "progress=continue", "out_time_us=90000000", "progress=end"]) {
      read(line);
    }
    expect(seen).toEqual([0.25, 1, 1]);
  });

  it("ignores negative times and other keys", () => {
    const seen: number[] = [];
    const read = createProgressReader(10, (fraction) => seen.push(fraction));
    read("out_time_us=-23000");
    read("out_time_ms=5000000");
    expect(seen).toEqual([0]);
  });
});

describe("isDiskFull", () => {
  it("recognises ffmpeg's disk-full errors", () => {
    expect(isDiskFull("[out#0/mp4] Error writing trailer: No space left on device")).toBe(true);
    expect(isDiskFull("av_interleaved_write_frame(): There is not enough space on the disk.")).toBe(true);
    expect(isDiskFull("Invalid data found when processing input")).toBe(false);
  });
});
