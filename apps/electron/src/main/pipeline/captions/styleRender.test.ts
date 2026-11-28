import { copyFile, mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { LANGUAGES } from "@shared/languages";
import type { LanguageCode } from "@shared/languages";
import { CaptionStylesFileSchema } from "@shared/schemas";
import type { CaptionStyle } from "@shared/schemas";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runTool } from "../../media";
import { writeTextAtomic } from "../project";
import { writeAss } from "./ass";
import type { Page } from "./pages";

// SPEC-090 M2 render tests: highlighting keeps glyph shapes, and each style preset looks like its golden
// frame. UPDATE_GOLDEN=1 rewrites the goldens; look at them before committing.
const APP_DIR = join(import.meta.dirname, "..", "..", "..", "..");
const EXE = process.platform === "win32" ? ".exe" : "";
const BIN_DIR = process.env.CLIPPER_BIN_DIR ? resolve(process.env.CLIPPER_BIN_DIR) : join(APP_DIR, "resources", "bin", "win-x64");
const FFMPEG = join(BIN_DIR, `ffmpeg${EXE}`);
const FONTS_DIR = join(APP_DIR, "resources", "fonts");
const GOLDEN_DIR = join(import.meta.dirname, "golden", "styles");
const UPDATE = process.env.UPDATE_GOLDEN === "1";
const BACKGROUND = { r: 0x3a, g: 0x7d, b: 0x44 }; // green: unlike white, yellow, black and the box

// two lines; the second word of the first line is the conjunct-heavy one we light up
const PAGE_TEXT: Record<LanguageCode, string[][]> = {
  bn: [["ক্ষমা", "স্ট্রেস", "নিচ্ছি"], ["freelancing", "শুরু"]],
  hi: [["क्षमा", "श्रद्धा", "कीजिए"], ["freelancing", "शुरू"]],
  en: [["Nobody", "tells", "you"], ["about", "clients"]],
};

let work: string;
let styles: CaptionStyle[];

beforeAll(async () => {
  work = await mkdtemp(join(tmpdir(), "clipper-caption-styles-"));
  await mkdir(join(work, "fonts"));
  for (const lang of Object.keys(LANGUAGES) as LanguageCode[]) {
    await copyFile(join(FONTS_DIR, LANGUAGES[lang].captionFont.file), join(work, "fonts", LANGUAGES[lang].captionFont.file));
  }
  styles = CaptionStylesFileSchema.parse(JSON.parse(await readFile(join(APP_DIR, "resources", "caption-styles.json"), "utf8"))).styles;
});

afterAll(async () => {
  await rm(work, { recursive: true, force: true });
});

async function ffmpeg(args: string[]) {
  const result = await runTool(FFMPEG, ["-hide_banner", "-nostdin", "-v", "error", "-y", ...args], { cwd: work });
  expect(result.exitCode, result.stderr).toBe(0);
}

// one frame at t=0.5 of a page whose 2nd word is active over [0, 1); plain = the same style without highlight
async function render(lang: LanguageCode, style: CaptionStyle, name: string, lit: boolean) {
  const lines = PAGE_TEXT[lang];
  const page: Page = { start: 0, end: 1, lines: lines.map((line) => line.join(" ")), lineWords: pageWithActive(lines, 1) };
  await writeTextAtomic(join(work, `${name}.ass`), writeAss([page], { lang, marginV: 440, marginSide: 60, style: lit ? style : { ...style, highlight: null } }));
  const colour = `0x${[BACKGROUND.r, BACKGROUND.g, BACKGROUND.b].map((value) => value.toString(16).padStart(2, "0")).join("")}`;
  await ffmpeg(["-f", "lavfi", "-i", `color=c=${colour}:s=1080x1920:d=1`, "-vf", `subtitles=${name}.ass:fontsdir=fonts`, "-ss", "0.5", "-frames:v", "1", `${name}.png`]);
  await ffmpeg(["-i", `${name}.png`, "-f", "rawvideo", "-pix_fmt", "rgb24", `${name}.rgb`]);
  return { png: join(work, `${name}.png`), pixels: await readFile(join(work, `${name}.rgb`)) };
}

// word `active` (flat index) starts at 0 and the next one at 1, so it's lit for the whole frame
function pageWithActive(lines: string[][], active: number) {
  let index = 0;
  return lines.map((line) => line.map((text) => {
    const flat = index++;
    return { text, start: flat < active ? -0.5 + flat * 0.01 : flat === active ? 0 : 1 + flat };
  }));
}

// where libass drew anything: a pixel far from the background colour
function coverage(pixels: Buffer) {
  const mask = new Uint8Array(pixels.length / 3);
  for (let index = 0; index < mask.length; index += 1) {
    const delta = Math.max(
      Math.abs((pixels[index * 3] ?? 0) - BACKGROUND.r),
      Math.abs((pixels[index * 3 + 1] ?? 0) - BACKGROUND.g),
      Math.abs((pixels[index * 3 + 2] ?? 0) - BACKGROUND.b),
    );
    mask[index] = delta > 40 ? 1 : 0;
  }
  return mask;
}

describe.skipIf(!existsSync(FFMPEG))("caption styles render (skipped without ffmpeg)", () => {
  it.each(["bn", "hi"] as const)("lighting a %s conjunct word changes its colour, not its shape (R7)", async (lang) => {
    const style = styles.find((item) => item.id === "bold-pop") as CaptionStyle;
    const plain = coverage((await render(lang, style, `${lang}-plain`, false)).pixels);
    const litFrame = await render(lang, style, `${lang}-lit`, true);
    const lit = coverage(litFrame.pixels);
    let different = 0;
    for (let index = 0; index < plain.length; index += 1) if (plain[index] !== lit[index]) different += 1;
    expect(different / plain.length).toBeLessThanOrEqual(0.005);
    // and the highlight really shows: some yellow pixels exist
    let yellow = 0;
    for (let index = 0; index < litFrame.pixels.length; index += 3) {
      if ((litFrame.pixels[index] ?? 0) > 200 && (litFrame.pixels[index + 1] ?? 0) > 170 && (litFrame.pixels[index + 2] ?? 0) < 90) yellow += 1;
    }
    expect(yellow).toBeGreaterThan(500);
  });

  it.each(["clean", "bold-pop", "boxed"].flatMap((id) => (["bn", "en", "hi"] as const).map((lang) => [id, lang] as const)))(
    "renders the %s style in %s like its golden frame",
    async (id, lang) => {
      const style = styles.find((item) => item.id === id) as CaptionStyle;
      const frame = await render(lang, style, `${id}-${lang}`, true);
      const golden = join(GOLDEN_DIR, `${id}-${lang}.png`);
      if (UPDATE) {
        await mkdir(GOLDEN_DIR, { recursive: true });
        await copyFile(frame.png, golden);
      }
      expect(existsSync(golden), `missing ${golden}: run with UPDATE_GOLDEN=1 and check it by eye`).toBe(true);
      await ffmpeg(["-i", golden, "-f", "rawvideo", "-pix_fmt", "rgb24", `${id}-${lang}-golden.rgb`]);
      const expected = await readFile(join(work, `${id}-${lang}-golden.rgb`));
      let different = 0;
      for (let index = 0; index < frame.pixels.length; index += 3) {
        const delta = Math.max(...[0, 1, 2].map((channel) => Math.abs((frame.pixels[index + channel] ?? 0) - (expected[index + channel] ?? 0))));
        if (delta > 32) different += 1;
      }
      expect(different / (frame.pixels.length / 3)).toBeLessThanOrEqual(0.02);
    },
  );
});
