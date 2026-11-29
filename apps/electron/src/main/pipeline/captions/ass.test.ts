import { LANGUAGES } from "@shared/languages";
import { describe, expect, it } from "vitest";
import { assTime, escapeText, parseAss, writeAss } from "./ass";
import type { Page } from "./pages";

describe("assTime", () => {
  it("writes H:MM:SS.cc", () => {
    expect(assTime(0)).toBe("0:00:00.00");
    expect(assTime(61.234)).toBe("0:01:01.23");
    expect(assTime(3725.999)).toBe("1:02:06.00");
  });
});

describe("escapeText (R6)", () => {
  it("escapes braces and keeps a backslash from forming \\N", () => {
    expect(escapeText("a {b} c\\Nd")).toBe("a \\{b\\} c\\⁠Nd");
  });
});

describe("writeAss (R5, R6)", () => {
  const pages: Page[] = [
    { start: 0, end: 1.5, lines: [String.raw`{weird} back\slash`, "x, y"] },
    { start: 1.5, end: 2.25, lines: [String.raw`ends with \N`] },
  ];

  it.each(["bn", "en", "hi"] as const)("round-trips %s pages through our parser", (lang) => {
    const parsed = parseAss(writeAss(pages, { lang, marginV: 440, marginSide: 60 }));

    expect(parsed.info).toMatchObject({ PlayResX: "1080", PlayResY: "1920", WrapStyle: "2" });
    expect(parsed.styles).toEqual([
      { name: "Caption", fontName: LANGUAGES[lang].captionFont.family, fontSize: Math.round(72 * LANGUAGES[lang].captionFontScale), alignment: 2, marginL: 60, marginR: 60, marginV: 440 },
    ]);
    expect(parsed.events).toEqual(pages.map((page) => ({ ...page, style: "Caption" })));
  });

  it("places the block from the caption anchor (SPEC-080 R14, SPEC-085 R7)", () => {
    const styleOf = (position: Parameters<typeof writeAss>[1]["position"]) => parseAss(writeAss([], { lang: "en", marginV: 420, marginSide: 60, position })).styles[0];
    expect(styleOf({ position: "top", y: 680 })).toMatchObject({ alignment: 8, marginV: 680 });
    expect(styleOf({ position: "bottom", marginV: 760 })).toMatchObject({ alignment: 2, marginV: 760 });
    expect(styleOf({ position: "seam" })).toMatchObject({ alignment: 5 });
    expect(styleOf(undefined)).toMatchObject({ alignment: 2, marginV: 420 });
  });

  it("uses a white bold fill, black outline 6 and no shadow", () => {
    const style = writeAss([], { lang: "en", marginV: 420, marginSide: 60 }).split("\n").find((line) => line.startsWith("Style:"));
    expect(style).toBe("Style: Caption,Montserrat ExtraBold,72,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,6,0,2,60,60,420,1");
  });

  it("adds 15% line spacing for Bangla and Hindi (at their scaled size, 72 × 1.12 = 81), none for English", () => {
    const line = (lang: "bn" | "en" | "hi") =>
      writeAss([{ start: 0, end: 1, lines: ["a", "b"] }], { lang, marginV: 420, marginSide: 60 }).split("\n").find((text) => text.startsWith("Dialogue:"));
    expect(line("en")).toBe("Dialogue: 0,0:00:00.00,0:00:01.00,Caption,,0,0,0,,a\\Nb");
    expect(line("bn")).toBe("Dialogue: 0,0:00:00.00,0:00:01.00,Caption,,0,0,0,,a\\N{\\fs12}\\h{\\fs81}\\Nb");
    expect(line("hi")).toBe(line("bn"));
  });
});
