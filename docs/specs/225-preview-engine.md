# SPEC-225: Preview engine and exact frame

| | |
|---|---|
| **Status** | Draft |
| **Milestone** | M7 |
| **Depends on** | SPEC-205 (go), SPEC-220 |
| **Code** | `src/renderer/src/components/editor/preview/` |

## Goal

Replace the hand-written `ClipPreview` drawing with a compositor that draws the render plan from the proxy, with libass-wasm for all text, plus an "Exact frame" button that shows a real FFmpeg still.

## Non-goals

- Effects the parity test can't confirm.

## Inputs and outputs

To be detailed before Ready.

## Rules

- R1. The preview reads only the render plan; no per-layout code in the renderer.
- R2. Seeking across segment joins shows the right source frame (the proxy is seeked per segment).
- R3. Exact frame: main renders one 1080×1920 PNG at the playhead in < 3 s on the build PC.
- R4. Safe-area guides per preset toggle on/off.
- R5. Playback ≥ 24 fps at 540×960 on the SPEC-205 reference machine.

## Language notes

Text is drawn only by libass-wasm with the bundled fonts; parity checked for bn/en/hi.

## Errors

To be detailed before Ready.

## Acceptance criteria

- [ ] Parity test (preview vs FFmpeg) passes for each layout and each language.
- [ ] Exact frame matches export (pixel diff ≤ 1%).
- [ ] fps measured and recorded.

## Test plan

Unit tests next to the code; render changes get golden images (bn/en/hi); visual features get a
preview-parity check (ADR-0011); UI checked with Playwright `_electron` at 1366×768.

## Open questions

To be listed before Ready.

## Implementation notes
