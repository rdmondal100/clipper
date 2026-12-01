# SPEC-260: Audio tracks, music and ducking

| | |
|---|---|
| **Status** | Draft |
| **Milestone** | M7 |
| **Depends on** | SPEC-220 |
| **Code** | `src/shared/renderPlan.ts`, `src/main/pipeline/render/` |

## Goal

Add music/SFX from the user's files with volume, fades and automatic ducking under speech, keeping loudness normalised for the preset.

## Non-goals

- Bundled music library (licensing).
- Noise reduction (P2).
- Voice tracks/dubbing (P3; the track type is reserved).

## Inputs and outputs

To be detailed before Ready.

## Rules

- R1. Audio items: file, edited-time range, source offset, gain dB, fade in/out.
- R2. Ducking: music drops by a set amount (default −12 dB) while words are spoken, from transcript timings (not sidechain), with 150 ms ramps.
- R3. `loudnorm` to the preset target is applied last, on the mix.
- R4. Waveforms for added audio are computed in the worker and cached.

## Language notes

None (ducking uses word timings in every language).

## Errors

To be detailed before Ready.

## Acceptance criteria

- [ ] Mix graph snapshot (unit).
- [ ] Ducking envelope matches word times (unit).
- [ ] Rendered fixture measures within ±1 LU of the target.

## Test plan

Unit tests next to the code; render changes get golden images (bn/en/hi); visual features get a
preview-parity check (ADR-0011); UI checked with Playwright `_electron` at 1366×768.

## Open questions

To be listed before Ready.

## Implementation notes
