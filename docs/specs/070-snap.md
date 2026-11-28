# SPEC-070: Snap clip edges

| | |
|---|---|
| **Status** | Done (M1 rules and M2 scene cuts) |
| **Milestone** | M1, polish in M2 |
| **Depends on** | SPEC-001, SPEC-050, SPEC-060 |
| **Code** | `src/main/pipeline/snap/` |

## Goal

Turn candidates into clips whose edges sound natural: they start at the beginning of a sentence,
end just after the last word, sit in pauses where possible, and respect the platform's length limits.

## Output

`stages/clips.json` (`ClipsSchema`): `clips: Array<{ id; candidateId; start; end; firstSegment;
lastSegment; title; hook; total; flags: string[] }>`. `id` equals the candidate id.

## Rules

- R1. Start = start of the first word of `startSegmentId` − 0.15 s, but not earlier than the end of
  the previous word + 0.02 s.
- R2. End = end of the last word of `endSegmentId` + 0.30 s, but not later than the start of the
  next word − 0.02 s.
- R3. If a pause (loudness below −40 dBFS for ≥ 0.25 s) lies within 0.8 s outside an edge, move
  the edge into the middle of the part of that pause inside those 0.8 s (so a long silence adds at
  most 0.4 s of dead air), still within the R1/R2 word bounds. With several, the one whose middle is
  nearest the edge wins.
- R4. Too short (< `minSec`): add the next segment (or the previous one if at the end of the video)
  until long enough, as long as it stays ≤ `maxSec`. Too long (> `maxSec`): drop trailing segments
  while still ≥ `minSec`. If neither works, drop the clip with a warning.
- R5. If the first word is in `LANGUAGES[lang].continuationWords` ("and", "কিন্তু", "लेकिन"…), add
  the flag `starts-mid-thought` and subtract 3 points from `total` (don't move the edge in v1).
- R6. **M2:** detect scene cuts in the proxy within ±3 s of each edge (ffmpeg scene score > 0.35).
  If a cut lies within 0.3 s inside the clip start, move the start to the cut so the clip doesn't
  open with one or two frames of the previous shot. Only when the cut is at or before the first
  word's start: a word is never cut (the edge rule wins).
- R6b. **M2:** the same at the end. A cut within 0.3 s inside the clip end moves the end back to the
  cut, only if the cut is at or after the last word's end. That way the clip doesn't close on a
  flash of the next shot.
- R6c. A move that would make the clip shorter than `minSec` is skipped. Detection runs after R4,
  through an injected `detectCuts` (the pipeline builds it from ffmpeg and the proxy). Without it,
  R6/R6b are skipped, and the CLI and tests still work.
- R7. Clips are re-sorted by `total` after R5.

## Acceptance criteria

- [x] Edges never cut inside a word (property test over random word arrays).
- [x] An edge moves into a nearby pause per R3 (synthetic loudness).
- [x] Length enforcement per R4, including the drop case.
- [x] `starts-mid-thought` is flagged for "কিন্তু", "लेकिन" and "But" openings.
- [x] (M2) A scene cut 0.2 s after the start moves the start to the cut; one 0.2 s before the end
      moves the end; neither moves into a word or below `minSec` (unit).
- [x] (M2) `detectSceneCuts` finds a hard cut in a real video within one frame (integration,
      skipped without ffmpeg).

## Test plan

`src/main/pipeline/snap/snap.test.ts`, pure functions with synthetic words/loudness.

## Implementation notes

- Code: `snap/snap.ts` (pure: `findPauses`, `snapEdges`, `snapClips`, `startsMidThought`) and
  `snap/index.ts` (the stage). Tests: `snap.test.ts` (includes a 200-seed property test using a small
  built-in PRNG, so no fast-check dependency) and `index.test.ts`.
- R3 clarified: "the middle of that pause" is the middle of the pause's part inside the 0.8 s
  search zone. Otherwise a 5 s silence next to an edge would open or close the clip with 2.5 s of
  dead air.
- Pauses come from `media/loudness.json` (0.5 s windows), so a pause is at least one window and its
  edges sit on a 0.5 s grid. The R1/R2 word bounds are applied after the pause move, so a coarse
  pause can never pull an edge into a word.
- Overlapping word times (previous word ends after the first word starts) make R1's bound
  impossible. In that case the edge sits exactly at the clip's own word, because the clip's own
  words win. R2 works the same way.
- R4 measures length on the snapped edges (R1–R3), not on segment times. "At the end of the video"
  means the clip already ends on the transcript's last segment.
- R5 compares the first word after NFC. It strips leading and trailing punctuation and symbols
  (`\p{P}`, `\p{S}`, so `But,` and `लेकिन।` match) and lowercases the word. `total` is floored at 0.
- Times are rounded to milliseconds, the same grid as the word times.
- Dropped clips are logged as warnings by clip id only (no transcript text). `clips.json` has no
  warnings field; if the UI needs them, add one with a schema version bump.
- The stage's settings key is language, `minSec` and `maxSec`.

**M2 (scene cuts, 2026-11-29)**

- Code: `snap/cuts.ts` (pure `applySceneCuts`, `cutWindows`) and `media/scenes.ts`
  (`createSceneDetector`: ffmpeg `select='gt(scene,0.35)',showinfo` on the 480p proxy, cut times read from
  `pts_time` on stderr). The snap stage takes an optional `detectCuts`; `createPipeline` builds it from
  ffmpeg. Stage version is now 2, and the settings key records whether cuts were used.
- R6b (end edge) and R6c (word safety, `minSec`) were added while building: the draft only moved the
  start, and moving it up to 0.3 s could have clipped the first word.
- A failing ffmpeg (e.g. a project without a proxy) finds no cuts instead of failing the job:
  this is polish, not a requirement.
- Each clip costs two short ffmpeg runs over 6 s of 480p proxy, well under a second each on the
  build PC. Tested on a real hard cut: found within one frame at 30 fps.
