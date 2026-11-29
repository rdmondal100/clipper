# SPEC-090: Captions

| | |
|---|---|
| **Status** | Done (M1 and M2 parts) |
| **Milestone** | M1 (static lines), M2 (word highlight, style presets) |
| **Depends on** | SPEC-001, SPEC-040, SPEC-070, SPEC-170 (fonts, libass) |
| **Code** | `src/main/pipeline/captions/` (`pages.ts`, `ass.ts`) |

## Goal

Burned-in captions that look right in Bangla, Hindi and English — no broken conjuncts, no tofu
boxes, readable on a phone, clear of platform buttons.

## Output

`stages/captions/<clipId>.ass` (Advanced SubStation Alpha), rendered by ffmpeg's libass in SPEC-100.

## Rules

**Building caption pages**

- R1. Words come from the transcript inside the clip range (times shifted to clip time). Edited
  captions from SPEC-150 override them.
- R2. A page has at most 2 lines; each line at most `LANGUAGES[lang].captionMaxGraphemesPerLine`
  graphemes. A word longer than a line gets a line to itself — words are never split (SPEC-001 R6).
- R3. Start a new page at a sentence end, at a pause ≥ 0.4 s, or when a page has shown for 2.5 s.
- R4. Lines are balanced (the break goes where the two lines are closest in length).

**ASS file**

- R5. `PlayResX 1080`, `PlayResY 1920`. Font = `LANGUAGES[lang].captionFont` (family name must match
  the font file's internal name). Bold, size 72, white fill, black outline 6, no shadow,
  bottom-center alignment. `MarginV` = the largest caption safe bottom among the project's presets
  and `MarginL/R` = the largest safe side, because one file serves every preset (SPEC-100).
- R6. Escape `{`, `}` and `\` in text; line breaks are `\N`.
- R7. **M2 word highlight:** one dialogue event per word interval, each showing the whole page.
  The page's time is split with no gaps or overlaps: from the page start to the first word's start
  nothing is highlighted, then word *i* is highlighted from its start until the next word starts,
  and the last word stays highlighted until the page ends. The active word is coloured by
  `{\1c&H…&}` before it and `{\r}` after it. Override tags sit only **between words** (after the
  space before, before the space after), never inside a word: a style change splits shaping runs
  and breaks conjuncts. Colour only, no scaling: a bigger active word would reflow the line on
  every word.
- R8. **M2 style presets** in `resources/caption-styles.json` (Zod: `CaptionStylesFileSchema`), so
  new presets need no code:
  - `clean`: the M1 look, no highlight.
  - `bold-pop` (default): white text, black outline, active word yellow.
  - `boxed`: white text on a dark translucent box (`BorderStyle 4`, libass's one box per event, so
    the bn/hi spacer line adds no sliver), active word yellow.

  A style sets font size, fill, outline colour and width, box colour and the highlight colour (or
  none). The font stays per language (R5).
- R9. **Choosing a style.** `project.settings.captionStyle` holds a style ID (optional). The file's
  `default` is used when it's absent. An unknown ID warns once and uses the default. The CLI takes
  `--caption-style <id>`. The new-project page shows a style picker (shadcn `Select`), filled from
  the settings view, with Output settings providing the default. The captions settings key includes
  the resolved style, so changing it reruns captions and render only.
- R10. **Position.** The caption block's anchor comes from `captionAnchor` in `src/shared/facecam.ts`:
  bottom safe area by default, the seam in `split` (SPEC-080), and clear of the webcam panel or
  bubble in `facecam` (SPEC-085 R7). The review preview uses the same function.

## Language notes

- Fonts cover native script + Latin, so Banglish/Hinglish lines render in one font (SPEC-001 R11).
- Line length is measured in graphemes, not characters.
- Bangla/Hindi need more vertical space (matras above and below): line spacing +15% for bn/hi.

## Render test strings

| Lang | Text |
|---|---|
| bn | ক্ষমা করবেন, আমি স্ট্রেস নিচ্ছি না। freelancing শুরু করুন |
| hi | क्षमा कीजिए, श्रद्धा से कहता हूँ। freelancing शुरू करें |
| en | Nobody tells you this about your first client. |

## Acceptance criteria

M1:

- [x] Page builder never splits a word and respects the per-language line limit (unit tests in bn,
      en, hi, including a very long Bangla word).
- [x] ASS output escapes special characters and parses back (round-trip test of our own parser).
- [x] Render test: one 1080×1920 frame per language with the test strings, checked by eye once
      (conjuncts intact, Latin words in the same font, no boxes), then stored as a golden PNG.
      The integration test compares new renders with the golden PNG (≤ 2% pixel difference) and
      is skipped when ffmpeg isn't available.

M2:

- [x] Word highlight follows word timing within one frame (33 ms at 30 fps): events tile the page
      exactly, each starting at its word's start (unit, bn/en/hi).
- [x] Override tags never land inside a word (unit: strip the tags and you get the page text back,
      and every tag is next to a space or a line edge).
- [x] Highlighting never changes how a word is shaped: a libass render of a Bangla and a Hindi page
      with a highlighted conjunct word has the same glyph coverage as the plain render (≤ 0.5% of
      pixels differ, ignoring colour). Integration, skipped without ffmpeg.
- [x] Each preset renders in bn, en and hi (golden PNG per style, checked by eye once).
- [x] The style file is parsed with Zod; an unknown style ID falls back to the default with one
      warning; `--caption-style` and the new-project picker set it.

## Implementation notes (M1)

- Code: `captions/pages.ts` (R1–R4), `captions/ass.ts` (writer + `parseAss`, which SPEC-150's editor
  can reuse), `captions/index.ts` (per-clip stage, `createCaptionsStage({ presets })`). Golden
  frames: `captions/golden/{bn,en,hi}.png`, checked by eye on 2026-11-28 (conjuncts ক্ষ স্ট্রে চ্ছি
  क्ष श्र द्ध हूँ intact, Latin "freelancing" in the same font, no boxes). Regenerate with
  `UPDATE_GOLDEN=1 npx vitest run src/main/pipeline/captions` and look at them before committing.
- The render test shows every page of a test string at once (all events at t=0); libass stacks
  overlapping events upwards. Pixels count as different when a channel differs by more than 32.
- Pages: a page stays up until the next page when that starts within 0.4 s, else for 0.4 s after
  its last word (never past the clip end). Without this, captions flicker between pages. Pause
  gaps are rounded to ms before comparing with 0.4 s (`1.4 - 1` is 0.3999… in floating point).
- Bangla/Hindi line spacing (+15%): ASS has no line-spacing field, so the two text lines are
  separated by a spacer line `\N{\fs11}\h{\fs72}\N` (11 = 15% of 72). The tags sit between lines,
  never inside a word; `parseAss` skips the spacer.
- R6 escaping: `{` → `\{` and `}` → `\}` (libass literal braces). `\` → `\` + U+2060 WORD JOINER, so
  a backslash from the transcript can never form `\N`, `\n` or `\h`. Verified in a libass render.
- `WrapStyle: 2` (no automatic wrapping): `pages.ts` already broke the lines at word boundaries.
- libass scales a font so its ascent + descent equal the font size. Hind and Hind Siliguri have
  tall metrics, so their glyphs look a little smaller than Montserrat's at size 72. Revisit with
  the M2 style presets if creators find bn/hi captions too small.
- R1's "edited captions from SPEC-150 override them" is not built yet: there is no editor. The stage
  is where that override goes.
- The CLI now loads `resources/presets.json` (`PresetsFileSchema`) and passes it to the pipeline.
  Before, it passed an empty list. If the file is missing, captions fails with a message naming it.
- `project/files.ts` gained `writeTextAtomic` (JSON writes now go through it) for the `.ass` file.
- The subtitles filter path: the render test runs ffmpeg with `cwd` set to the work folder and
  relative names, which avoids escaping Windows drive colons. SPEC-100 must either do the same or
  escape `:` and `\` in the `subtitles=` and `fontsdir=` paths.
- No reframe stage yet (M2), so captions run right after snap; the stage is per clip.

## Implementation notes (M2)

- Code: `captions/styles.ts` (reads `resources/caption-styles.json`; a built-in Clean style is the
  fallback when the file is missing), `ass.ts` (`styleFields`, `wordIntervals`, `highlightedLine`),
  `pages.ts` (`Page.lineWords`: each line's words with their start times; `lines` is unchanged).
  The style flows like the presets: CLI and main read the file, the worker gets it in the start
  message, and the settings view lists `{ id, label, highlight }` plus the default.
- Colours: the Style line takes `&HAABBGGRR` (AA = transparency), but an override tag takes
  `&HBBGGRR&`. Using the 8-digit form in a tag matched nothing in my tests.
- **Boxed = libass `BorderStyle 4`** (checked by rendering on 2026-11-29, bundled ffmpeg 9.1): one
  box around the whole event in `BackColour`. `Outline` does two things there: it pads the box and
  draws a text outline. So the outline colour is fully transparent (`&HFF000000`) and `Outline` =
  the padding. `BorderStyle 3` draws one box per line, with a gap where the bn/hi spacer line is.
- **`captionFontScale`** (new registry field, SPEC-001 table): bn/hi 1.12, en 1. Side by side,
  Hind and Hind Siliguri looked clearly smaller than Montserrat at the same size (as the M1 notes
  predicted). Now 72 → 81 for bn/hi; the 16-grapheme line limit still fits 1080 px. The M1 goldens
  for bn/hi were regenerated and checked by eye again.
- Shaping check: `styleRender.test.ts` renders a two-line bn and hi page with the conjunct word lit
  (স্ট্রেস, श्रद्धा), and again unlit. The masks of "pixel differs from the background" must match
  within 0.5%. Both pass, with plenty of yellow pixels showing the highlight is really there.
  Goldens per style and language live in `captions/golden/styles/`, checked by eye: conjuncts intact,
  whole words lit, one padded box.
- The captions stage is now version 3. Its settings key includes the resolved style, so changing a
  project's style reruns captions and render only.

## Open questions

- Final fonts (Hind Siliguri / Hind / Montserrat vs Noto) after the render test — update SPEC-001.
- Caption position: bottom safe zone vs upper third (some creators prefer captions mid-screen).
