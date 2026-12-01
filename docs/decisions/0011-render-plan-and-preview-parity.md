# ADR-0011: One render plan drives both the FFmpeg render and the editor preview

Status: Proposed (needs SPEC-205 spike result)
Date: 2026-12-01

## Context

The final output is FFmpeg + libass (SPEC-090, SPEC-100); that stays. The editor preview
(`ClipPreview.tsx`) is a second, hand-written copy of the look: each layout is redrawn on a
canvas and captions are imitated with CSS. Each new feature (cuts, text, logos, animations) would
have to be written twice and the two would drift — users would see one thing and export another.

Options considered: keep the imitation (cheap, drifts); render previews with FFmpeg (exact, but
no smooth scrubbing on mid-range PCs); one shared plan with libass compiled to WebAssembly in the
preview (chosen by the owner).

## Decision

- A pure function `renderPlan(doc, reframe, preset, assets)` in `src/shared/` returns a list of
  timed layers: video segments with crop/scale/position, image layers, text/caption ASS document,
  audio clips with gains and fades.
- **Export**: the pipeline turns the plan into one FFmpeg `filter_complex` (SPEC-220).
- **Preview**: the renderer draws the same plan on a canvas from the 480p proxy (SPEC-225).
- **All text** — captions, hooks, CTAs, free text — is written as ASS events by one writer
  (`captions/ass.ts` grows). The preview draws them with libass-wasm (JASSUB or equivalent), the
  export with FFmpeg's libass. Same engine, same fonts, same shaping.
- An "Exact frame" action renders one still with real FFmpeg for pixel-perfect checks.
- A parity test renders frames both ways for bn/en/hi fixtures and fails above a pixel-diff
  threshold.

## Consequences

- New dependency (libass-wasm). SPEC-205 must confirm its licence (LGPL-compatible with our
  bundling), that its build uses HarfBuzz (Bengali/Devanagari shaping), and that it keeps ≥ 24 fps
  preview on an 8 GB / integrated-GPU PC. If the spike fails, fall back to FFmpeg-rendered
  preview snippets and supersede this ADR.
- `ClipPreview.tsx`'s per-layout drawing code is replaced by the plan compositor.
- Effects that the canvas can't reproduce cheaply are only allowed if the parity test passes.
