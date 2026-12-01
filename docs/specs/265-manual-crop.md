# SPEC-265: Manual crop and zoom override

| | |
|---|---|
| **Status** | Draft |
| **Milestone** | M7 |
| **Depends on** | SPEC-080, SPEC-210, SPEC-225 |
| **Code** | `src/main/pipeline/reframe/`, editor components |

## Goal

Let the user drag the 9:16 window over the source and set keyframes, overriding the automatic face path for part or all of a clip; simple punch-in zoom.

## Non-goals

- Rotation, stabilisation, masking.

## Inputs and outputs

To be detailed before Ready.

## Rules

- R1. Override keyframes are in source time, merged over the auto path for their range.
- R2. Zoom 1.0–2.0×; never upscale more than 2× beyond source pixels.
- R3. Works with the fill layout; split/facecam get per-panel offsets only.

## Language notes

None.

## Errors

To be detailed before Ready.

## Acceptance criteria

- [ ] Merge of override + auto path (unit).
- [ ] Rendered frame shows the overridden crop (integration).

## Test plan

Unit tests next to the code; render changes get golden images (bn/en/hi); visual features get a
preview-parity check (ADR-0011); UI checked with Playwright `_electron` at 1366×768.

## Open questions

To be listed before Ready.

## Implementation notes
