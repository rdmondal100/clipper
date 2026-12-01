# SPEC-290: Post kit and export queue

| | |
|---|---|
| **Status** | Draft |
| **Milestone** | M7 |
| **Depends on** | SPEC-280, SPEC-100 |
| **Code** | `src/main/clips/`, `src/main/pipeline/render/presets.ts`, renderer |

## Goal

For every clip: per-platform title, description and hashtags in the project's script (LLM-drafted, editable), a cover frame and copy buttons; export through a queue with naming rules, history and retry. Adds 1:1, 4:5 and 16:9 presets.

## Non-goals

- Direct upload (a v1.1 spec).

## Inputs and outputs

To be detailed before Ready.

## Rules

- R1. Post text is generated from the clip's segments (ADR-0003 style) and stored in the edit document.
- R2. Export queue: concurrency from the hardware profile, cancel, retry failed, history list.
- R3. File names from a pattern (`{project}-{clip}-{platform}`), ASCII-safe (SPEC-100 R6); text in a UTF-8 BOM sidecar per clip.
- R4. The presets schema allows other sizes (drop the 1080×1920 literal).

## Language notes

Titles/hashtags in native script; hashtag rules per language from the registry.

## Errors

To be detailed before Ready.

## Acceptance criteria

- [ ] Post text schema + generation with a fake LLM per language (unit).
- [ ] Queue retry and cancel (unit).
- [ ] 4:5 and 16:9 renders (integration).

## Test plan

Unit tests next to the code; render changes get golden images (bn/en/hi); visual features get a
preview-parity check (ADR-0011); UI checked with Playwright `_electron` at 1366×768.

## Open questions

To be listed before Ready.

## Implementation notes
