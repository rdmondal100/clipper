# SPEC-310: Auto-update and signed installer

| | |
|---|---|
| **Status** | Draft |
| **Milestone** | M7 |
| **Depends on** | SPEC-170, ADR-0013 |
| **Code** | `src/main/updates/`, electron-builder config |

## Goal

Ship updates safely: signed installer, `electron-updater` with a release feed, update only when no job is running.

## Non-goals

- Delta updates, beta channels (later).

## Inputs and outputs

To be detailed before Ready.

## Rules

- R1. Updates download in the background and install on restart, never during a job.
- R2. The signature is verified before install.
- R3. Buying the certificate needs owner approval (paid spend).

## Language notes

None.

## Errors

To be detailed before Ready.

## Acceptance criteria

- [ ] Update from N to N+1 on a clean VM (manual check, screenshots).

## Test plan

Unit tests next to the code; render changes get golden images (bn/en/hi); visual features get a
preview-parity check (ADR-0011); UI checked with Playwright `_electron` at 1366×768.

## Open questions

To be listed before Ready.

## Implementation notes
