# SPEC-230: Timeline editor and silence removal

| | |
|---|---|
| **Status** | Draft |
| **Milestone** | M7 |
| **Depends on** | SPEC-210, SPEC-225 |
| **Code** | `src/renderer/src/components/editor/timeline/`, `src/main/clips/` |

## Goal

A multi-track timeline for one clip: split, delete, ripple, reorder and extend main-track segments; layer tracks shown and movable; zoom, snapping, waveform; one-click silence removal from word timings.

## Non-goals

- Multiple sources on the main track.
- Free keyframe curves.

## Inputs and outputs

To be detailed before Ready.

## Rules

- R1. Split at playhead (S), delete selection (Delete = ripple), extend edges into the source beyond the original clip, snapped to word gaps.
- R2. Snapping targets: playhead, word edges, segment edges, layer edges; Alt disables.
- R3. Timeline zoom from 1 s to the full clip; frame step with , and .
- R4. Track mute/hide/lock.
- R5. Remove silences: gaps between words longer than a threshold (default 0.6 s) become cuts, leaving 0.15 s padding; one undoable batch.
- R6. Every action is a SPEC-210 operation (undoable).

## Language notes

Word edges come from the transcript; tests in bn/en/hi.

## Errors

To be detailed before Ready.

## Acceptance criteria

- [ ] Each R1–R5 action produces the expected document (unit).
- [ ] Silence removal on a fixture shortens it by the expected amount without cutting words.
- [ ] Keyboard-only use works; 1366×768 without horizontal page scroll.

## Test plan

Unit tests next to the code; render changes get golden images (bn/en/hi); visual features get a
preview-parity check (ADR-0011); UI checked with Playwright `_electron` at 1366×768.

## Open questions

To be listed before Ready.

## Implementation notes
