import type { HardwareProfile } from "@shared/types";

type Detected = Omit<HardwareProfile, "profile" | "reasons">;

const POWER_VRAM_GB = 12;
const BALANCED_VRAM_GB = 6;

function gpuLine(gpu: Detected["gpus"][number]) {
  return gpu.vramGb === undefined ? `${gpu.name}, VRAM unknown` : `${gpu.name}, ${gpu.vramGb} GB VRAM`;
}

// SPEC-155 R9: the GPU with the most known VRAM decides; unknown VRAM counts as lite
function recommendProfile(detected: Detected): HardwareProfile {
  const vram = Math.max(0, ...detected.gpus.map((gpu) => gpu.vramGb ?? 0));
  const profile = vram >= POWER_VRAM_GB ? "power" : vram >= BALANCED_VRAM_GB ? "balanced" : "lite";
  const reasons = detected.gpus.length > 0 ? detected.gpus.map(gpuLine) : ["No graphics card found"];
  reasons.push(`${detected.ramGb} GB RAM, ${detected.threads} CPU threads`);
  if (detected.encoder) reasons.push(`Video encoder: ${detected.encoder}`);
  return { ...detected, profile, reasons };
}

export { recommendProfile };
export type { Detected };
