import { PresetsFileSchema } from "@shared/schemas";
import type { Preset, PresetId } from "@shared/schemas";
import type { Logger } from "../log";
import { readJsonFile } from "../project";

// resources/presets.json is data (limits change), parsed like any outside file; missing reads as none
async function readPresets(path: string, log: Logger): Promise<Preset[]> {
  return (await readJsonFile(path, PresetsFileSchema, log))?.presets ?? [];
}

// the project's presets in the order the user chose them; unknown ids are left out
function selectPresets(ids: PresetId[], presets: Preset[]) {
  return ids.flatMap((id) => presets.filter((preset) => preset.id === id));
}

// presets that would encode the same file: the frame rate cap only matters above the source rate
function renderKey(preset: Preset, sourceFps: number) {
  return JSON.stringify({
    width: preset.width,
    height: preset.height,
    fps: sourceFps > preset.maxFps ? preset.maxFps : null,
    loudness: preset.loudnessLUFS,
  });
}

export { readPresets, renderKey, selectPresets };
