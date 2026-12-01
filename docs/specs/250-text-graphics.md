# SPEC-250: Text, hooks and graphics layers

| | |
|---|---|
| **Status** | Draft |
| **Milestone** | M7 |
| **Depends on** | SPEC-220, SPEC-225, SPEC-240 |
| **Code** | `src/shared/renderPlan.ts`, `src/main/pipeline/captions/ass.ts`, editor components |

## Goal

Hook title (from the LLM hook, editable), free text layers, image/logo/watermark layers, with simple in/out animations (fade, pop, slide).

## Non-goals

- Sticker library, lower-third templates (P1/P2).

## Inputs and outputs

To be detailed before Ready.

## Rules

- R1. Text layers are ASS events (same writer as captions) with their own style.
- R2. Image layers are FFmpeg `overlay` inputs with position, scale, opacity and time range.
- R3. The hook layer defaults to the first 3 s, text = clip hook, editable.
- R4. Drag/resize on the preview edits the layer; values snap to safe area and centre.

## Language notes

Hooks are in the project's language and script; wrapping is grapheme-safe; tests bn/en/hi.

## Errors

To be detailed before Ready.

## Acceptance criteria

- [ ] Golden images for hook + logo in each language.
- [ ] Parity test passes for animated text at 3 timestamps.

## Test plan

Unit tests next to the code; render changes get golden images (bn/en/hi); visual features get a
preview-parity check (ADR-0011); UI checked with Playwright `_electron` at 1366×768.

## Open questions

To be listed before Ready.

## Implementation notes
