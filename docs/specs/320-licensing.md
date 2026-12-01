# SPEC-320: Licensing, free and Pro

| | |
|---|---|
| **Status** | Draft |
| **Milestone** | M7 |
| **Depends on** | ADR-0013 |
| **Code** | `src/main/licensing/`, renderer settings |

## Goal

Activate a Pro licence key, check entitlements in main, gate Pro features with clear explanations, work offline for 30 days.

## Non-goals

- Payment UI inside the app (the provider's checkout page is used).

## Inputs and outputs

To be detailed before Ready.

## Rules

- R1. Entitlements are decided in main and sent to the renderer; the renderer never decides.
- R2. Free never loses: pipeline, core editor, single export, reliability features.
- R3. Offline grace 30 days; after that Pro features lock but projects and files stay usable.
- R4. The provider is chosen by comparing merchant-of-record options (tax, BD/IN payment methods, licence API, fees).

## Language notes

Upgrade screens in English for v1; a bn/hi UI is decided in M6.

## Errors

To be detailed before Ready.

## Acceptance criteria

- [ ] Entitlement logic with a fake clock and fake provider (unit).
- [ ] Gates explain, never crash (UI check).

## Test plan

Unit tests next to the code; render changes get golden images (bn/en/hi); visual features get a
preview-parity check (ADR-0011); UI checked with Playwright `_electron` at 1366×768.

## Open questions

To be listed before Ready.

## Implementation notes
