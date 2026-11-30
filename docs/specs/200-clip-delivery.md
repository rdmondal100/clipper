# SPEC-200: Live clips, guaranteed clip count, user timestamps

| | |
|---|---|
| **Status** | Done |
| **Milestone** | M2 |
| **Depends on** | SPEC-060, SPEC-070, SPEC-140 |
| **Code** | `apps/electron/src/main/pipeline/highlights/`, `src/shared/timestamps.ts`, `src/renderer/src/pages/` |

## Goal

Users see each clip the moment it is rendered, always get the number of clips they asked for, and
can optionally paste timestamps (found with another AI or by hand) that Clipper cuts as clips.

## Non-goals

- No in-app video player beyond the existing Play (opens the system player) and the review editor.
- No CLI flag for timestamps yet.

## Inputs and outputs

- `Project.settings.manualClips?: { start: number; end: number; title?: string }[]` (max 30).
- `parseTimestamps(text)` in `src/shared/timestamps.ts`: one range per line, `m:ss-m:ss` or
  `h:mm:ss - h:mm:ss` (also `–`/`to`), optional title after the range.

## Rules

R1. While a job runs, the project page lists every clip whose export files exist, and reloads the list
    each time the runner moves to another stage or clip. Each listed clip can be played.
R2. Highlights always returns `clipCount` candidates (or `manualClips.length` if larger) when the
    video is long enough: after ranking, it tops up first with filler windows built from uncovered
    transcript segments (lengths within minSec–maxSec, loudest first), then with candidates dropped
    as overlaps (near-duplicates are the last resort). Fillers score low (all rubric scores 1).
R3. Filler titles and hooks are the first transcript words of the window (grapheme-safe), so they
    are in the video's language and script.
R4. Each manual range becomes a candidate (start/end snapped outward to whole segments, but never
    into a segment an earlier range already took, so back-to-back ranges both survive; total 100,
    title from the line or the first transcript words). Manual candidates come first, are never
    dropped by ranking, and LLM candidates overlapping them are removed.
R5. When manual ranges already reach `clipCount`, no LLM call is made, and no LLM is needed: the
    job preflight (SPEC-120 R12) and the New project form skip the "choose an AI provider" check.
R6. Manual ranges outside the transcript, or with end ≤ start, are skipped with a warning.

## Language notes

Filler and manual titles reuse transcript text, truncated with `truncateGraphemes`, so bn/hi
conjuncts stay whole.

## Errors

- Timestamp text that can't be parsed: the New project form names the bad line and blocks Create.
- Snap (SPEC-070) can still drop a clip it can't fit to the length limits; its warning stays.

## Acceptance criteria

- [x] `parseTimestamps` reads `m:ss`, `h:mm:ss`, separators `-`, `–`, `to`, titles, and reports bad lines.
- [x] Highlights tops up to `clipCount` with low-score fillers when the LLM finds too few.
- [x] Manual ranges become the first candidates; overlapping LLM picks are dropped.
- [x] Enough manual ranges skip the LLM entirely, including the job preflight (`jobs/start.test.ts`).
- [x] Back-to-back manual ranges stay separate clips (`highlights/index.test.ts`).
- [x] The project page shows rendered clips while the job runs.

## Test plan

`shared/timestamps.test.ts`; `highlights/fill.test.ts` (fake segments, en/bn/hi titles). UI by hand.

## Implementation notes

- Filler/manual logic lives in `highlights/fill.ts`; the stage's `settingsKey` includes `manualClips`.
- No new dependencies.
- Fixed 2026-11-30 (found while checking SPEC-150 in the app): the job preflight still demanded an
  AI provider when the timestamps filled every clip, and back-to-back timestamps lost every second
  range to outward snapping. `preflight` now takes `needsLlm` (`needsLlm(settings)` in
  `jobs/preflight.ts`; start reads `project.json`; `job:preflight` takes an optional `needsLlm`).
