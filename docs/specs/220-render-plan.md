# SPEC-220: Render plan and filter_complex render

| | |
|---|---|
| **Status** | Draft |
| **Milestone** | M7 |
| **Depends on** | ADR-0010, ADR-0011, SPEC-210, SPEC-100 |
| **Code** | `src/shared/renderPlan.ts`, `src/main/pipeline/render/` |

## Goal

Build the render from a pure `renderPlan()` instead of one `-ss/-to` range and one `-vf` chain, so clips can have several segments and, later, layers and audio tracks. No new UI.

## Non-goals

- New layer types' UI (later specs).
- Any change in how existing single-range clips look.

## Inputs and outputs

To be detailed before Ready.

## Rules

- R1. `renderPlan(doc, reframe, preset, assets)` is pure and lives in `shared/`.
- R2. Multi-segment clips use one input per segment (input seeking, frame accurate) joined with `concat`; audio gets 10 ms fades at each join to avoid clicks.
- R3. Layer order: layout → image/B-roll overlays → ASS text/captions → fps cap. Audio: segments → music/SFX mix → `loudnorm` last.
- R4. A one-segment, v1-migrated clip renders the same as today (same filters; checked by frame hash on a fixture).
- R5. Paths in the graph use the existing `filterPath` escaping.

## Language notes

None beyond SPEC-090 (captions still come from the ASS writer).

## Errors

To be detailed before Ready.

## Acceptance criteria

- [ ] Plan snapshots for 1/2/3 segments (unit).
- [ ] filter_complex args snapshot (unit).
- [ ] A 3-segment fixture renders with in-sync audio at each join (integration, short fixture).
- [ ] R4 equivalence on the en fixture.

## Test plan

Unit tests next to the code; render changes get golden images (bn/en/hi); visual features get a
preview-parity check (ADR-0011); UI checked with Playwright `_electron` at 1366×768.

## Open questions

To be listed before Ready.

## Implementation notes
