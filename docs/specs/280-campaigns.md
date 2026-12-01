# SPEC-280: Campaigns, compliance checker and bulk review

| | |
|---|---|
| **Status** | Draft |
| **Milestone** | M7 |
| **Depends on** | SPEC-270 |
| **Code** | `src/main/campaigns/`, renderer |

## Goal

Campaign rules (required CTA/text, watermark/logo, min/max length, caption preset, hashtags, aspect) attached to projects; each clip shows which rules pass or fail with a fix button; bulk approve/reject/export.

## Non-goals

- Fetching campaign briefs from Whop or other platforms automatically.

## Inputs and outputs

To be detailed before Ready.

## Rules

- R1. Rules are checked from the edit document + render plan, never from video pixels.
- R2. Each failed rule names the fix and, where possible, applies it (e.g. add the CTA layer).
- R3. Bulk review: grid of clips, keyboard approve/reject, filter by failing rule.

## Language notes

Required CTA text is stored in the campaign's language; hashtags validated as written.

## Errors

To be detailed before Ready.

## Acceptance criteria

- [ ] Each rule's pass/fail on fixtures (unit).
- [ ] Bulk approve 30 clips by keyboard (UI check).

## Test plan

Unit tests next to the code; render changes get golden images (bn/en/hi); visual features get a
preview-parity check (ADR-0011); UI checked with Playwright `_electron` at 1366×768.

## Open questions

To be listed before Ready.

## Implementation notes
