# SPEC-300: Performance and reliability hardening

| | |
|---|---|
| **Status** | Draft |
| **Milestone** | M7 |
| **Depends on** | SPEC-210 to SPEC-290 |
| **Code** | main, worker and renderer |

## Goal

Make the studio dependable on an 8 GB PC with long and 4K sources: memory caps, disk-space checks, crash recovery, missing-media relink, clear error messages, logs the user can send.

## Non-goals

- Telemetry upload.

## Inputs and outputs

To be detailed before Ready.

## Rules

- R1. Editing a 2 h / 4K source keeps total app memory under 1.5 GB.
- R2. Killing the app mid-edit loses at most the last 0.5 s of edits.
- R3. Missing source or asset: the project still opens and offers relink.
- R4. A render failure shows the FFmpeg reason in plain words and a retry.

## Language notes

None.

## Errors

To be detailed before Ready.

## Acceptance criteria

- [ ] Measured memory table on the build PC (limited to 8 GB).
- [ ] Kill-and-reopen test (scripted).
- [ ] Relink flow (UI check).

## Test plan

Unit tests next to the code; render changes get golden images (bn/en/hi); visual features get a
preview-parity check (ADR-0011); UI checked with Playwright `_electron` at 1366×768.

## Open questions

To be listed before Ready.

## Implementation notes
