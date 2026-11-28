import { LANGUAGES } from "@shared/languages";
import type { LanguageCode } from "@shared/languages";
import type { Page } from "./pages";

const PLAY_RES = { x: 1080, y: 1920 }; // R5
const FONT_SIZE = 72;
const OUTLINE = 6;
const STYLE_NAME = "Caption";
const BOTTOM_CENTER = 2; // numpad alignment
const MIDDLE_CENTER = 5; // SPEC-080 split: on the seam between the two halves; MarginV is ignored
const INDIC_EXTRA_SPACING = 0.15; // bn/hi matras need room above and below (Language notes)
const WORD_JOINER = "⁠";

type AssOptions = {
  lang: LanguageCode;
  marginV: number; // caption safe bottom (SPEC-100 presets)
  marginSide: number;
  position?: "bottom" | "seam"; // seam: SPEC-080 split layout, so captions never cover a face
};

type AssEvent = { start: number; end: number; style: string; lines: string[] };
type AssStyle = { name: string; fontName: string; fontSize: number; alignment: number; marginL: number; marginR: number; marginV: number };

// bn/hi get their extra line spacing from a spacer line this tall between the two text lines
function spacerPx(lang: LanguageCode) {
  return LANGUAGES[lang].script === "Latn" ? 0 : Math.round(FONT_SIZE * INDIC_EXTRA_SPACING);
}

// the spacer: an empty line whose height comes from a small font size; tags sit between lines, never in a word (R7)
function spacerLine(px: number) {
  return `{\\fs${px}}\\h{\\fs${FONT_SIZE}}`;
}

// R6: `\{` and `\}` are libass's literal braces; a word joiner after `\` stops `\N`, `\n`, `\h` from forming
function escapeText(text: string) {
  return text.replace(/\\/g, `\\${WORD_JOINER}`).replace(/\{/g, "\\{").replace(/\}/g, "\\}");
}

// H:MM:SS.cc, the only time format ASS knows
function assTime(seconds: number) {
  const cs = Math.max(0, Math.round(seconds * 100));
  const h = Math.floor(cs / 360000);
  const m = Math.floor((cs % 360000) / 6000);
  const s = Math.floor((cs % 6000) / 100);
  return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(cs % 100).padStart(2, "0")}`;
}

// SPEC-090 M1: static two-line pages, white bold text with a black outline
function writeAss(pages: Page[], options: AssOptions) {
  const { lang, marginV, marginSide } = options;
  const alignment = options.position === "seam" ? MIDDLE_CENTER : BOTTOM_CENTER;
  const font = LANGUAGES[lang].captionFont.family;
  const spacer = spacerPx(lang);
  const separator = spacer > 0 ? `\\N${spacerLine(spacer)}\\N` : "\\N";
  const style = [STYLE_NAME, font, FONT_SIZE, "&H00FFFFFF", "&H00FFFFFF", "&H00000000", "&H00000000", -1, 0, 0, 0, 100, 100, 0, 0, 1, OUTLINE, 0, alignment, marginSide, marginSide, marginV, 1];
  const events = pages.map((page) =>
    `Dialogue: 0,${assTime(page.start)},${assTime(page.end)},${STYLE_NAME},,0,0,0,,${page.lines.map(escapeText).join(separator)}`);

  return [
    "[Script Info]",
    "ScriptType: v4.00+",
    `PlayResX: ${PLAY_RES.x}`,
    `PlayResY: ${PLAY_RES.y}`,
    "WrapStyle: 2", // no automatic wrapping: pages.ts already broke the lines at word boundaries
    "ScaledBorderAndShadow: yes",
    "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    `Style: ${style.join(",")}`,
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
    ...events,
    "",
  ].join("\n");
}

function parseTime(text: string) {
  const match = /^(\d+):(\d{2}):(\d{2})\.(\d{2})$/.exec(text.trim());
  if (!match) throw new Error(`Bad ASS time: ${text}`);
  return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]) + Number(match[4]) / 100;
}

// visible text of one dialogue: override blocks dropped, escapes undone, spacer lines skipped
function parseText(text: string) {
  const lines: string[] = [];
  let line = "";
  let visible = false; // a line with only tags and \h is a spacer
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    const next = text[index + 1];
    if (char === "{") {
      const close = text.indexOf("}", index);
      index = close === -1 ? text.length : close;
    } else if (char === "\\" && next === "N") {
      if (visible) lines.push(line);
      line = "";
      visible = false;
      index += 1;
    } else if (char === "\\" && next === "h") {
      index += 1;
    } else if (char === "\\" && (next === "{" || next === "}")) {
      line += next;
      visible = true;
      index += 1;
    } else if (char === "\\" && next === WORD_JOINER) {
      line += "\\";
      visible = true;
      index += 1;
    } else {
      line += char;
      visible = true;
    }
  }
  if (visible) lines.push(line);
  return lines;
}

// reads back what writeAss writes (tests, and SPEC-150's caption editor later)
function parseAss(content: string) {
  const styles: AssStyle[] = [];
  const events: AssEvent[] = [];
  let styleFormat: string[] = [];
  let eventFormat: string[] = [];
  const info: Record<string, string> = {};
  let section = "";
  for (const raw of content.split(/\r?\n/)) {
    const line = raw.trimEnd();
    const header = /^\[(.+)\]$/.exec(line);
    if (header) {
      section = header[1] ?? "";
      continue;
    }
    const colon = line.indexOf(":");
    if (colon === -1) continue;
    const key = line.slice(0, colon);
    const value = line.slice(colon + 1).trimStart();
    if (section === "Script Info") info[key] = value;
    if (key === "Format") {
      const fields = value.split(",").map((field) => field.trim());
      if (section === "V4+ Styles") styleFormat = fields;
      if (section === "Events") eventFormat = fields;
    }
    if (key === "Style") {
      const values = value.split(",");
      const field = (name: string) => values[styleFormat.indexOf(name)] ?? "";
      styles.push({
        name: field("Name"),
        fontName: field("Fontname"),
        fontSize: Number(field("Fontsize")),
        alignment: Number(field("Alignment")),
        marginL: Number(field("MarginL")),
        marginR: Number(field("MarginR")),
        marginV: Number(field("MarginV")),
      });
    }
    if (key === "Dialogue") {
      // Text is the last field and may contain commas
      const parts = value.split(",");
      const head = parts.slice(0, eventFormat.length - 1);
      const field = (name: string) => head[eventFormat.indexOf(name)] ?? "";
      const text = parts.slice(eventFormat.length - 1).join(",");
      events.push({ start: parseTime(field("Start")), end: parseTime(field("End")), style: field("Style"), lines: parseText(text) });
    }
  }
  return { info, styles, events };
}

export { assTime, escapeText, parseAss, writeAss };
export type { AssEvent, AssOptions, AssStyle };
