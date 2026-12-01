# SPEC-240: Caption studio

| | |
|---|---|
| **Status** | Draft |
| **Milestone** | M7 |
| **Depends on** | SPEC-210, SPEC-220, SPEC-090 |
| **Code** | `src/main/pipeline/captions/`, `src/renderer/src/components/editor/captions/` |

## Goal

Full caption control: font, size, colours, stroke, shadow, box, position, active-word highlight, keyword emphasis, words per page, per-word edits, and saved presets (stored in the library, ADR-0012).

## Non-goals

- Translation, speaker labels, emoji (P1).

## Inputs and outputs

To be detailed before Ready.

## Rules

- R1. Style = preset id + overrides; the resolved style goes to the ASS writer only.
- R2. User fonts are copied into the library and passed to libass via `fontsdir`; a font missing glyphs for the project's script is refused with a message.
- R3. Position: drag the vertical position within the preset's safe area.
- R4. Keyword emphasis: marked words get a second colour/scale; never splits a grapheme.
- R5. Max words/characters per line respected with grapheme-safe wrapping (SPEC-001 helpers).

## Language notes

Bangla/Hindi line spacing (+15%) and conjunct-safe wrapping kept; golden images per language for each new style attribute.

## Errors

To be detailed before Ready.

## Acceptance criteria

- [ ] Golden images: stroke, shadow, box, position, emphasis × bn/en/hi.
- [ ] A font without Bengali glyphs is refused for a bn project.
- [ ] Preset save/apply round-trip.

## Test plan

Unit tests next to the code; render changes get golden images (bn/en/hi); visual features get a
preview-parity check (ADR-0011); UI checked with Playwright `_electron` at 1366×768.

## Open questions

To be listed before Ready.

## Implementation notes
