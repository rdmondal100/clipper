# ADR-0010: Edit document v2 — tracks, a time map and history owned by main

Status: Accepted
Date: 2026-12-01

## Context

The Studio milestone (M7) turns the review editor into a short-form editor: cuts inside a clip,
text/logo/music layers, batch edits and undo. Today `edits/<clipId>.json` (`ClipEditsSchema` v1,
SPEC-150) is a flat set of optional fields: one `start/end` range, edited words, a style id, a
layout and a status. Every patch rewrites the whole file and there is no history. A clip can only
be one continuous range of the source.

The owner chose a **clip-centric layered editor** (not a general multi-source NLE): each clip has
one main track cut from its project's source video, plus layer tracks.

## Decision

- `edits/<clipId>.json` gets `schemaVersion: 2`:
  - `main: Segment[]` — ordered source ranges `{ id, srcStart, srcEnd }`, all from the project
    source. The clip's output timeline is their concatenation ("edited time").
  - `tracks` — `captions` (style ref + overrides + edited words), `text`, `image`, `broll`,
    `audio` (music/SFX/voice). Every item has an id, an edited-time range and `z` order.
  - `reframe` — optional manual crop keyframes that override the automatic path (SPEC-265).
  - `output` — aspect preset, caption safe area.
  - `status`, `templateId?`, `campaignId?`, `updatedAt`.
- One pure module `src/shared/timeMap.ts` maps edited time ↔ source time. Captions, reframe
  keyframes and the renderer all go through it.
- v1 files are migrated **on read** (one segment = old `start/end`, old fields mapped). Files are
  only rewritten as v2 when the user next edits the clip.
- **History lives in main**: every change is an operation `{ before, after }` patch on the
  document. Main keeps an undo/redo stack per clip (cap 200), persisted to
  `edits/<clipId>.history.jsonl` so undo survives a restart. Batch edits are one operation per
  clip with a shared `batchId`, so they undo together.
- Autosave stays: the document is written atomically (`writeJsonAtomic`) ≤ 500 ms after a change.

## Consequences

- Per-clip stage hashing still works: the runner hashes the effective v2 document.
- Every consumer of `ClipEdits` (captions, reframe, render, clip service, review UI) changes once.
- Words stay stored in **source time** inside v2 so cutting a segment never loses caption
  timing; edited time is derived through `timeMap`.
- A general multi-source timeline is out of scope; adding it later means a new ADR.
