# SPEC-070: Snap clip edges

| | |
|---|---|
| **Status** | Done (M1 rules); M2 adds scene cuts (R6) |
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
  open with one or two frames of the previous shot.
- R7. Clips are re-sorted by `total` after R5.

## Acceptance criteria

- [x] Edges never cut inside a word (property test over random word arrays).
- [x] An edge moves into a nearby pause per R3 (synthetic loudness).
- [x] Length enforcement per R4, including the drop case.
- [x] `starts-mid-thought` is flagged for "কিন্তু", "लेकिन" and "But" openings.
- [ ] (M2) A scene cut 0.2 s after the start moves the start to the cut.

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
