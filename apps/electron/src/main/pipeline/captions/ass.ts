import type { CaptionAnchor } from "@shared/facecam";
import { LANGUAGES } from "@shared/languages";
import type { LanguageCode } from "@shared/languages";
import type { CaptionStyle } from "@shared/schemas";
import type { Page, PageWord } from "./pages";
import { CLEAN_CAPTION_STYLE } from "./styles";

const PLAY_RES = { x: 1080, y: 1920 }; // R5
const STYLE_NAME = "Caption";
const BORDER_OUTLINE = 1;
const BORDER_EVENT_BOX = 4; // libass: one box around the whole event in BackColour; Outline pads it
const TRANSPARENT = "&HFF000000";
const BOTTOM_CENTER = 2; // numpad alignment
const TOP_CENTER = 8;
const MIDDLE_CENTER = 5; // SPEC-080 split: on the seam between the two halves; MarginV is ignored
const INDIC_EXTRA_SPACING = 0.15; // bn/hi matras need room above and below (Language notes)
const WORD_JOINER = "⁠";

type AssOptions = {
  lang: LanguageCode;
  marginV: number; // caption safe bottom (SPEC-100 presets)
  marginSide: number;
  position?: CaptionAnchor; // shared/facecam captionAnchor; absent: bottom at marginV
  style?: CaptionStyle; // R8; absent: the M1 look
};

// RRGGBB (+ opacity) → ASS's &HAABBGGRR, where AA is transparency
function assColour(hex: string, opacity = 1) {
  const alpha = Math.round((1 - opacity) * 255).toString(16).padStart(2, "0");
  return `&H${alpha}${hex.slice(4, 6)}${hex.slice(2, 4)}${hex.slice(0, 2)}`.toUpperCase();
}

// the Style line's colours and border for a preset (R8)
function styleFields(style: CaptionStyle) {
  if (style.box) {
    // the outline only pads the box: it's drawn fully transparent
    return { primary: assColour(style.text), outline: TRANSPARENT, back: assColour(style.box.colour, style.box.opacity), border: BORDER_EVENT_BOX, width: style.box.padding };
  }
  return { primary: assColour(style.text), outline: assColour(style.outline), back: "&H00000000", border: BORDER_OUTLINE, width: style.outlineWidth };
}

// override tags take &HBBGGRR& (no alpha); the Style line is the one with &HAABBGGRR
function tagColour(hex: string) {
  return ("&H" + hex.slice(4, 6) + hex.slice(2, 4) + hex.slice(0, 2) + "&").toUpperCase();
}

// R7: one line with word `active` coloured; tags only touch the spaces around it, never its letters
function highlightedLine(words: readonly PageWord[], active: number, colour: string) {
  return words.map((word, index) => (index === active ? `{\\1c${colour}}${escapeText(word.text)}{\\r}` : escapeText(word.text))).join(" ");
}

// R7: the page's time split by word starts, with no gaps or overlaps; index -1 = nothing lit yet
function wordIntervals(page: Page) {
  const starts = (page.lineWords ?? []).flat().map((word) => word.start);
  const intervals: Array<{ start: number; end: number; active: number }> = [];
  if (starts.length === 0 || (starts[0] ?? 0) > page.start) intervals.push({ start: page.start, end: starts[0] ?? page.end, active: -1 });
  starts.forEach((start, index) => {
    const begin = Math.max(page.start, start);
    const end = Math.min(page.end, starts[index + 1] ?? page.end);
    if (end > begin) intervals.push({ start: begin, end, active: index });
  });
  return intervals;
}

type AssEvent = { start: number; end: number; style: string; lines: string[] };
type AssStyle = { name: string; fontName: string; fontSize: number; alignment: number; marginL: number; marginR: number; marginV: number };

// bn/hi get their extra line spacing from a spacer line this tall between the two text lines
function spacerPx(lang: LanguageCode, fontSize: number) {
  return LANGUAGES[lang].script === "Latn" ? 0 : Math.round(fontSize * INDIC_EXTRA_SPACING);
}

// the spacer: an empty line whose height comes from a small font size; tags sit between lines, never in a word (R7)
function spacerLine(px: number, fontSize: number) {
  return `{\\fs${px}}\\h{\\fs${fontSize}}`;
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

// SPEC-090: two-line pages in a style preset (M1 look by default), with the active word lit (R7)
function writeAss(pages: Page[], options: AssOptions) {
  const { lang, marginV, marginSide } = options;
  const preset = options.style ?? CLEAN_CAPTION_STYLE;
  const fontSize = Math.round(preset.fontSize * LANGUAGES[lang].captionFontScale); // same visual size in every script
  // SPEC-080 R14 / SPEC-085 R7: the anchor keeps captions off faces, the cam panel and game HUDs
  const anchor = options.position ?? { position: "bottom", marginV };
  const alignment = anchor.position === "seam" ? MIDDLE_CENTER : anchor.position === "top" ? TOP_CENTER : BOTTOM_CENTER;
  const verticalMargin = anchor.position === "top" ? anchor.y : anchor.position === "bottom" ? anchor.marginV : marginV;
  const font = LANGUAGES[lang].captionFont.family;
  const spacer = spacerPx(lang, fontSize);
  const separator = spacer > 0 ? `\\N${spacerLine(spacer, fontSize)}\\N` : "\\N";
  const fields = styleFields(preset);
  const style = [STYLE_NAME, font, fontSize, fields.primary, fields.primary, fields.outline, fields.back, -1, 0, 0, 0, 100, 100, 0, 0, fields.border, fields.width, 0, alignment, marginSide, marginSide, verticalMargin, 1];
  const dialogue = (start: number, end: number, text: string) => `Dialogue: 0,${assTime(start)},${assTime(end)},${STYLE_NAME},,0,0,0,,${text}`;
  const highlight = preset.highlight ? tagColour(preset.highlight) : undefined;
  const events = pages.flatMap((page) => {
    const lineWords = page.lineWords;
    if (!highlight || !lineWords) return [dialogue(page.start, page.end, page.lines.map(escapeText).join(separator))];
    return wordIntervals(page).map(({ start, end, active }) => {
      let offset = 0; // flat word index → (line, word in line)
      const lines = lineWords.map((words) => {
        const line = highlightedLine(words, active - offset, highlight);
        offset += words.length;
        return line;
      });
      return dialogue(start, end, lines.join(separator));
    });
  });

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
