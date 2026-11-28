import { copyFile, mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { LANGUAGES } from "@shared/languages";
import type { LanguageCode } from "@shared/languages";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runTool } from "../../media";
import { writeTextAtomic } from "../project";
import { writeAss } from "./ass";
import { buildPages } from "./pages";

// SPEC-090 render test: libass draws each language's test strings like the golden PNG (≤ 2% pixels differ).
// UPDATE_GOLDEN=1 rewrites the goldens; look at them before committing.
const APP_DIR = join(import.meta.dirname, "..", "..", "..", "..");
const EXE = process.platform === "win32" ? ".exe" : "";
const BIN_DIR = process.env.CLIPPER_BIN_DIR ? resolve(process.env.CLIPPER_BIN_DIR) : join(APP_DIR, "resources", "bin", "win-x64");
const FFMPEG = join(BIN_DIR, `ffmpeg${EXE}`);
const FONTS_DIR = join(APP_DIR, "resources", "fonts");
const GOLDEN_DIR = join(import.meta.dirname, "golden");
const UPDATE = process.env.UPDATE_GOLDEN === "1";
const MAX_DIFFERENT = 0.02;
const CHANNEL_TOLERANCE = 32; // antialiasing differences between libass builds

const TEST_STRINGS: Record<LanguageCode, string> = {
  bn: "ক্ষমা করবেন, আমি স্ট্রেস নিচ্ছি না। freelancing শুরু করুন",
  hi: "क्षमा कीजिए, श्रद्धा से कहता हूँ। freelancing शुरू करें",
  en: "Nobody tells you this about your first client.",
};

let work: string;

beforeAll(async () => {
  work = await mkdtemp(join(tmpdir(), "clipper-captions-"));
  // the subtitles filter gets relative names from cwd, so no drive-letter escaping is needed here
  await mkdir(join(work, "fonts"));
  for (const lang of Object.keys(LANGUAGES) as LanguageCode[]) {
    await copyFile(join(FONTS_DIR, LANGUAGES[lang].captionFont.file), join(work, "fonts", LANGUAGES[lang].captionFont.file));
  }
});

afterAll(async () => {
  await rm(work, { recursive: true, force: true });
});

async function ffmpeg(args: string[]) {
  const result = await runTool(FFMPEG, ["-hide_banner", "-nostdin", "-v", "error", "-y", ...args], { cwd: work });
  expect(result.exitCode, result.stderr).toBe(0);
}

// every page of the test string on screen at once; libass stacks overlapping events upwards
async function renderFrame(lang: LanguageCode) {
  const words = TEST_STRINGS[lang].split(" ").map((w) => ({ w, s: 0, e: 0.1 }));
  const pages = buildPages(words, lang, 1).map((page) => ({ ...page, start: 0, end: 1 }));
  await writeTextAtomic(join(work, `${lang}.ass`), writeAss(pages, { lang, marginV: 440, marginSide: 60 }));
  await ffmpeg(["-f", "lavfi", "-i", "color=c=0x4a6a8a:s=1080x1920:d=1", "-vf", `subtitles=${lang}.ass:fontsdir=fonts`, "-frames:v", "1", `${lang}.png`]);
  return join(work, `${lang}.png`);
}

async function rgb(png: string, name: string) {
  await ffmpeg(["-i", png, "-f", "rawvideo", "-pix_fmt", "rgb24", `${name}.rgb`]);
  return readFile(join(work, `${name}.rgb`));
}

describe.skipIf(!existsSync(FFMPEG))("caption render (skipped without ffmpeg)", () => {
  it.each(["bn", "en", "hi"] as const)("renders the %s test strings like the golden frame", async (lang) => {
    const frame = await renderFrame(lang);
    const golden = join(GOLDEN_DIR, `${lang}.png`);
    if (UPDATE) {
      await mkdir(GOLDEN_DIR, { recursive: true });
      await copyFile(frame, golden);
    }
    expect(existsSync(golden), `missing ${golden}: run with UPDATE_GOLDEN=1 and check it by eye`).toBe(true);

    const actual = await rgb(frame, `${lang}-actual`);
    const expected = await rgb(golden, `${lang}-golden`);
    expect(actual.length).toBe(1080 * 1920 * 3);
    expect(expected.length).toBe(actual.length);
    let different = 0;
    for (let index = 0; index < actual.length; index += 3) {
      const delta = Math.max(
        Math.abs((actual[index] ?? 0) - (expected[index] ?? 0)),
        Math.abs((actual[index + 1] ?? 0) - (expected[index + 1] ?? 0)),
        Math.abs((actual[index + 2] ?? 0) - (expected[index + 2] ?? 0)),
      );
      if (delta > CHANNEL_TOLERANCE) different += 1;
    }
    expect(different / (1080 * 1920)).toBeLessThanOrEqual(MAX_DIFFERENT);
  });
});
