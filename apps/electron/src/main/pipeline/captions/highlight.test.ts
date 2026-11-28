import type { LanguageCode } from "@shared/languages";
import type { CaptionStyle, Word } from "@shared/schemas";
import { CaptionStylesFileSchema } from "@shared/schemas";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseAss, writeAss } from "./ass";
import { buildPages } from "./pages";
import { resolveCaptionStyle } from "./styles";

const BOLD_POP: CaptionStyle = { id: "bold-pop", label: "Bold pop", fontSize: 76, text: "FFFFFF", outline: "000000", outlineWidth: 7, box: null, highlight: "FFD60A" };
const BOXED: CaptionStyle = { ...BOLD_POP, id: "boxed", fontSize: 68, outlineWidth: 0, box: { colour: "000000", opacity: 0.65, padding: 14 } };

const TEXT: Record<LanguageCode, string> = {
  bn: "ক্ষমা করবেন আমি স্ট্রেস নিচ্ছি না",
  hi: "क्षमा कीजिए श्रद्धा से कहता हूँ",
  en: "Nobody tells you this about clients",
};

function pagesFor(lang: LanguageCode) {
  const words: Word[] = TEXT[lang].split(" ").map((w, index) => ({ w, s: 0.5 + index * 0.37, e: 0.5 + index * 0.37 + 0.3 }));
  return { words, pages: buildPages(words, lang, 10) };
}

function dialogues(ass: string) {
  return ass.split("\n").filter((line) => line.startsWith("Dialogue:"));
}

const toSeconds = (time: string) => {
  const [h, m, s] = time.split(":").map(Number);
  return (h ?? 0) * 3600 + (m ?? 0) * 60 + (s ?? 0);
};

describe.each(["bn", "hi", "en"] as const)("word highlight in %s (R7)", (lang) => {
  const { words, pages } = pagesFor(lang);
  const ass = writeAss(pages, { lang, marginV: 420, marginSide: 60, style: BOLD_POP });
  const events = dialogues(ass).map((line) => {
    const [, start = "", end = ""] = line.split(",");
    return { start: toSeconds(start), end: toSeconds(end), text: line.split(",,0,0,0,,")[1] ?? "" };
  });

  it("tiles each page exactly, one event per word, starting at the word (within a frame)", () => {
    const pageCount = pages.length;
    expect(events).toHaveLength(words.length); // pages start on a word, so there's no unlit lead-in
    for (const [index, event] of events.entries()) {
      expect(Math.abs(event.start - (words[index]?.s ?? 0))).toBeLessThanOrEqual(1 / 30);
      const next = events[index + 1];
      if (next && next.start < (pages.find((page) => page.end > event.start + 1e-6)?.end ?? Infinity)) expect(event.end).toBeCloseTo(next.start, 2);
    }
    expect(pageCount).toBeGreaterThanOrEqual(1);
  });

  it("lights exactly the active word, with tags only between words", () => {
    for (const [index, event] of events.entries()) {
      const lit = [...event.text.matchAll(/\{\\1c&H0AD6FF&\}([^{]+)\{\\r\}/g)].map((match) => match[1]);
      expect(lit).toEqual([words[index]?.w]);
      // every tag is next to a space, a line break or the text's ends: never inside a word
      for (const match of event.text.matchAll(/\{[^}]*\}/g)) {
        const before = event.text[(match.index ?? 0) - 1];
        const after = event.text[(match.index ?? 0) + match[0].length];
        const edgeBefore = before === undefined || before === " " || event.text.slice(0, match.index).endsWith("\\N");
        const edgeAfter = after === undefined || after === " " || after === "\\" || after === "{";
        expect(edgeBefore || edgeAfter).toBe(true);
        expect(/^\{\\(1c&H[0-9A-F]{6}&|r|fs\d+)\}$/.test(match[0])).toBe(true);
      }
    }
  });

  it("parses back to the page text", () => {
    const parsed = parseAss(ass).events;
    for (const event of parsed) {
      const page = pages.find((item) => event.start >= item.start - 0.01 && event.end <= item.end + 0.01);
      expect(event.lines).toEqual(page?.lines);
    }
  });
});

describe("style presets (R8)", () => {
  it("writes the style's colours as &HAABBGGRR and a box as libass BorderStyle 4 with a transparent outline", () => {
    const { pages } = pagesFor("en");
    const pop = parseAss(writeAss(pages, { lang: "en", marginV: 420, marginSide: 60, style: BOLD_POP }));
    expect(pop.styles[0]).toMatchObject({ fontSize: 76 });
    const boxed = writeAss(pages, { lang: "bn", marginV: 420, marginSide: 60, style: BOXED });
    const styleLine = boxed.split("\n").find((line) => line.startsWith("Style:")) ?? "";
    expect(styleLine).toContain(",&H00FFFFFF,&H00FFFFFF,&HFF000000,&H59000000,");
    expect(styleLine.split(",").slice(15, 17)).toEqual(["4", "14"]);
  });

  it("without a highlight colour, writes one event per page (the M1 look)", () => {
    const { pages } = pagesFor("hi");
    const ass = writeAss(pages, { lang: "hi", marginV: 420, marginSide: 60, style: { ...BOLD_POP, highlight: null } });
    expect(dialogues(ass)).toHaveLength(pages.length);
  });

  it("ships a valid styles file whose default exists, and falls back for an unknown id", async () => {
    const file = CaptionStylesFileSchema.parse(JSON.parse(await readFile(join(import.meta.dirname, "..", "..", "..", "..", "resources", "caption-styles.json"), "utf8")));
    expect(file.styles.map((style) => style.id)).toEqual(["clean", "bold-pop", "boxed"]);
    expect(resolveCaptionStyle(file, undefined)).toMatchObject({ style: { id: "bold-pop" }, known: true });
    expect(resolveCaptionStyle(file, "boxed")).toMatchObject({ style: { id: "boxed" }, known: true });
    expect(resolveCaptionStyle(file, "neon")).toMatchObject({ style: { id: "bold-pop" }, known: false });
    expect(() => CaptionStylesFileSchema.parse({ ...file, default: "neon" })).toThrow(/default/);
  });
});
