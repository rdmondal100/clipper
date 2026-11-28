import { availableParallelism, totalmem } from "node:os";
import { app } from "electron";
import type { HardwareProfile } from "@shared/types";
import { runTool } from "../media";
import { chooseEncoder } from "../pipeline/render/encoders";
import { recommendProfile } from "./profile";
import type { Detected } from "./profile";

const NVIDIA_VENDOR = 0x10de;
const SOFTWARE_RENDERER_VENDOR = 0x1414; // "Microsoft Basic Render Driver": not a real GPU
const NVIDIA_SMI_TIMEOUT_MS = 3000;

type GpuDevice = { vendorId?: number; deviceString?: string };

// R8: nvidia-smi knows the VRAM of NVIDIA cards; other vendors stay unknown
async function nvidiaVram(): Promise<Map<string, number>> {
  const vram = new Map<string, number>();
  try {
    const result = await runTool("nvidia-smi", ["--query-gpu=name,memory.total", "--format=csv,noheader,nounits"], { signal: AbortSignal.timeout(NVIDIA_SMI_TIMEOUT_MS) });
    if (result.exitCode !== 0) return vram;
    for (const line of result.stdout.split(/\r?\n/)) {
      const [name, mib] = line.split(",").map((part) => part.trim());
      if (name && mib && Number.isFinite(Number(mib))) vram.set(name, Math.round((Number(mib) / 1024) * 10) / 10);
    }
  } catch {
    // not installed or too slow: VRAM unknown
  }
  return vram;
}

async function detect(ffmpeg: string): Promise<HardwareProfile> {
  const info = (await app.getGPUInfo("basic")) as { gpuDevice?: GpuDevice[] };
  const devices = (info.gpuDevice ?? []).filter((device) => device.vendorId !== SOFTWARE_RENDERER_VENDOR && device.deviceString);
  const vram = devices.some((device) => device.vendorId === NVIDIA_VENDOR) ? await nvidiaVram() : new Map<string, number>();
  const gpus = devices.map((device) => {
    const name = device.deviceString as string;
    const known = [...vram.entries()].find(([vramName]) => name.includes(vramName) || vramName.includes(name));
    return known ? { name, vramGb: known[1] } : { name };
  });
  const encoder = await chooseEncoder(ffmpeg).catch(() => undefined);
  const detected: Detected = {
    gpus,
    ramGb: Math.round(totalmem() / 1024 ** 3),
    threads: availableParallelism(),
    ...(encoder ? { encoder } : {}),
  };
  return recommendProfile(detected);
}

// R8: once per app start, on first use; the window never waits for it
let cached: Promise<HardwareProfile> | undefined;

function hardwareProfile(ffmpeg: string) {
  cached ??= detect(ffmpeg);
  return cached;
}

export { hardwareProfile };
