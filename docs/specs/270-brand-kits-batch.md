# SPEC-270: Brand kits, templates and batch apply

| | |
|---|---|
| **Status** | Draft |
| **Milestone** | M7 |
| **Depends on** | ADR-0012, SPEC-240, SPEC-250, SPEC-260 |
| **Code** | `src/main/library/`, `src/main/clips/`, renderer |

## Goal

Save a brand kit (fonts, colours, logo, caption preset, layout, music) and templates (a set of layers); apply them to one clip, selected clips or a whole project in one undoable action.

## Non-goals

- Team sharing, cloud sync.

## Inputs and outputs

To be detailed before Ready.

## Rules

- R1. Library tables in SQLite, assets content-addressed (ADR-0012).
- R2. Batch apply writes one SPEC-210 operation per clip with a shared batchId.
- R3. Changing a brand kit marks dependent clips stale; it never re-renders on its own.
- R4. Applying a template keeps the clip's own caption text.

## Language notes

Templates carry per-language font choices; a bn project uses the template's bn font.

## Errors

To be detailed before Ready.

## Acceptance criteria

- [ ] Apply to 20 clips and undo as one (unit).
- [ ] Stale marking after a kit change (unit).

## Test plan

Unit tests next to the code; render changes get golden images (bn/en/hi); visual features get a
preview-parity check (ADR-0011); UI checked with Playwright `_electron` at 1366×768.

## Open questions

To be listed before Ready.

## Implementation notes
