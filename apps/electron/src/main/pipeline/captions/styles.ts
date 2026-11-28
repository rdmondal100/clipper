// SPEC-090 R8/R9: caption style presets from resources/caption-styles.json, and which one a project uses.
import { CaptionStylesFileSchema } from "@shared/schemas";
import type { CaptionStyle, CaptionStylesFile } from "@shared/schemas";
import type { Logger } from "../log";
import { readJsonFile } from "../project";

// the M1 look; used when the file is missing, so captions never fail for want of a style
const CLEAN: CaptionStyle = { id: "clean", label: "Clean", fontSize: 72, text: "FFFFFF", outline: "000000", outlineWidth: 6, box: null, highlight: null };
const BUILT_IN: CaptionStylesFile = { schemaVersion: 1, default: "clean", styles: [CLEAN] };

async function readCaptionStyles(path: string, log: Logger): Promise<CaptionStylesFile> {
  return (await readJsonFile(path, CaptionStylesFileSchema, log)) ?? BUILT_IN;
}

// R9: the project's choice, else the file's default; `known` says whether the choice was found
function resolveCaptionStyle(file: CaptionStylesFile, id: string | undefined) {
  const fallback = file.styles.find((style) => style.id === file.default) ?? file.styles[0] ?? CLEAN;
  if (id === undefined) return { style: fallback, known: true };
  const chosen = file.styles.find((style) => style.id === id);
  return chosen ? { style: chosen, known: true } : { style: fallback, known: false };
}

export { BUILT_IN as BUILT_IN_CAPTION_STYLES, CLEAN as CLEAN_CAPTION_STYLE, readCaptionStyles, resolveCaptionStyle };
