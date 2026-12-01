# SPEC-205: Preview parity spike (libass-wasm + canvas compositor)

| | |
|---|---|
| **Status** | Draft |
| **Milestone** | M7 |
| **Depends on** | ADR-0011, SPEC-090, SPEC-150 |
| **Code** | scratch prototype only (`apps/electron/scripts/spikes/preview-parity/`), not shipped |

## Goal

Prove or disprove ADR-0011 before any editor work depends on it: can the renderer draw captions
with libass in WebAssembly over the 480p proxy, look the same as FFmpeg's burn-in for bn/en/hi,
and stay smooth on a modest PC? Time-boxed to 2 days.

## Non-goals

- No production UI, no edit document changes, no new IPC.

## Inputs and outputs

- Inputs: the bn/en/hi fixtures in `fixtures/`, the `.ass` files the captions stage writes, the
  bundled caption fonts.
- Output: a results table in this spec (licence, shaping, fps, diff scores) and a go/no-go note on
  ADR-0011.

## Rules

- R1. **Licence**: record the licence of the chosen package and every bundled library (libass,
  HarfBuzz, FreeType, FriBidi). It must allow shipping in a closed-source Electron app (LGPL
  dynamic/separate-file use is fine; GPL-only is a no-go).
- R2. **Shaping**: the WASM build must use HarfBuzz. Render `ক্ষমা স্বপ্ন রক্ত` (bn) and `क्षमा
  स्वप्न रक्त` (hi) and compare with the FFmpeg frame.
- R3. **Parity**: for 5 timestamps per language, the preview frame vs the FFmpeg frame (same
  1080×1920 size, captions only on a black background) differ by ≤ 1% of pixels at a per-channel
  tolerance of 16.
- R4. **Speed**: canvas compositor + libass at 540×960 keeps ≥ 24 fps playback on the build PC
  with the CPU limited to 4 threads, and the renderer's memory grows < 300 MB.
- R5. Check whether FFmpeg trac #10384 (Bengali in the subtitles filter) affects our FFmpeg build;
  the existing golden images say it doesn't — confirm.

## Language notes

The whole point: Bangla and Hindi conjuncts and reph/matra placement must match exactly.

## Errors

None (spike).

## Acceptance criteria

- [ ] Results table for R1–R5 filled in below.
- [ ] Go/no-go written; ADR-0011 set to Accepted or superseded.

## Test plan

Spike script driven by Playwright `_electron` (see "driving the app" notes); frame diff with a
tiny pixel-compare helper in the script.

## Open questions

- JASSUB vs `@jellyfin/libass-wasm`: which is maintained and smaller?

## Implementation notes
