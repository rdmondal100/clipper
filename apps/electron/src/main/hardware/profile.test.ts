import { describe, expect, it } from "vitest";
import { recommendProfile } from "./profile";

const BASE = { ramGb: 16, threads: 12 };

describe("recommendProfile (SPEC-155 R9)", () => {
  it.each([
    [5.9, "lite"],
    [6, "balanced"],
    [11.9, "balanced"],
    [12, "power"],
  ] as const)("%s GB VRAM is %s", (vramGb, profile) => {
    expect(recommendProfile({ ...BASE, gpus: [{ name: "NVIDIA GeForce RTX", vramGb }] }).profile).toBe(profile);
  });

  it("counts unknown VRAM and no GPU as lite, and says why", () => {
    const intel = recommendProfile({ ...BASE, gpus: [{ name: "Intel(R) UHD Graphics 770" }], encoder: "h264_qsv" });
    expect(intel.profile).toBe("lite");
    expect(intel.reasons).toEqual(["Intel(R) UHD Graphics 770, VRAM unknown", "16 GB RAM, 12 CPU threads", "Video encoder: h264_qsv"]);
    expect(recommendProfile({ ...BASE, gpus: [] }).reasons[0]).toBe("No graphics card found");
  });

  it("goes by the GPU with the most VRAM", () => {
    expect(recommendProfile({ ...BASE, gpus: [{ name: "Intel" }, { name: "NVIDIA", vramGb: 8 }] }).profile).toBe("balanced");
  });
});
