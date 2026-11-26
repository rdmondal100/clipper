# SPEC-050: Segment into sentences

| | |
|---|---|
| **Status** | Done |
| **Milestone** | M1 |
| **Depends on** | SPEC-001, SPEC-040 |
| **Code** | `src/main/pipeline/segment/` (`segment.ts` pure, `index.ts` reads/writes the two files, + tests) |

## Goal

Group timed words into short numbered segments (roughly sentences). Segments are what the LLM
picks by ID (ADR-0003) and what clip edges snap to.

## Output

`stages/segments.json` (`SegmentsSchema`):

```ts
{ schemaVersion: 1, segments: Array<{ id: number; start: number; end: number;
  text: string; firstWord: number; lastWord: number }> }   // word indices into transcript.words
```

## Rules

- R1. A segment ends after a word for which `isSentenceEnd(word, lang)` is true (SPEC-001 R8).
- R2. A segment also ends at a pause of at least 0.8 s between words, even without punctuation.
  (Whisper often leaves Bangla/Hindi unpunctuated, so this rule does a lot of work.)
- R3. Maximum length 15 s: a longer segment is split at its longest internal pause (repeat until
  every part is ≤ 15 s). If there is no pause ≥ 0.2 s, split at the word nearest the middle.
  Equally long pauses: the one nearest the middle wins (then the earlier one). A single word
  longer than 15 s can't be split and stays as it is.
- R4. Minimum length 1.0 s: a shorter segment merges into the following one, unless that would
  exceed 15 s; then (or when it is the last one) it merges into the previous one, unless that would
  exceed 15 s; otherwise it stays short. Merges repeat while the result is still under 1.0 s.
- R5. IDs are consecutive integers from 0 in time order.
- R6. `text` is the words joined with single spaces and passed through `normalizeText`.
- R7. Pure and deterministic: the same transcript always gives the same segments.

## Language notes

- bn/hi: `।` and `॥` end sentences; `.` also does (Whisper sometimes uses it).
- en: `.` after common abbreviations (Mr. Dr. vs. e.g. i.e.) does not end a sentence. The list is
  the registry's `abbreviations` (SPEC-001), checked by `isSentenceEnd`; bn/hi have none yet.
- Code-mixed text: punctuation rules follow the project language.

## Errors

| Case | Behaviour |
|---|---|
| `transcript.json` missing or invalid | Fail: "The transcript is missing or damaged. Run transcribe again (--force transcribe)." |
| Transcript has no words | Fail: "No speech was found in this video, so there is nothing to make clips from." (SPEC-040 writes such a transcript with a warning; this is where the job stops) |

## Acceptance criteria

- [x] Bangla words ending in `।` split into separate segments; same for Hindi.
- [x] Unpunctuated Bangla words with a 1.0 s pause split at the pause.
- [x] A 40 s run-on sentence becomes segments ≤ 15 s, split at the longest pauses.
- [x] A 0.4 s segment ("হ্যাঁ।") merges with its neighbour.
- [x] "Dr. Rahman said…" stays one segment in en.
- [x] IDs are 0..n−1, segments are contiguous and cover every word exactly once.

## Test plan

`src/main/pipeline/segment/segment.test.ts` with hand-written word arrays in bn, en and hi.
No fixtures or binaries needed — a good first stage for the agent to build.

## Implementation notes

API (no Electron, no binaries):

- `segmentWords(words, language)` in `segment/segment.ts`: pure, returns `Segment[]` (`[]` for no
  words). Exports `MAX_SEC` (15) and `MIN_SEC` (1).
- `createSegmentStage()` → `Stage` (`version: 1`, `readsSource: false`, `settingsKey`: language).
  Registered in `createPipeline` after transcribe. It spawns nothing, so the CLI's `binsForStage`
  needs no entry for it.

Decisions and gotchas:

- **Float tolerance:** every threshold (0.8 s pause, 0.2 s, 15 s, 1 s) is compared with a 1e-6
  tolerance. Word times are float sums, and `2.3 − 1.5` is `0.7999999999999998`; without it an
  exact 0.8 s pause wouldn't split. The same tolerance makes "equally long pauses" (R3) robust.
- **R3 "word nearest the middle"** means the gap between two words whose midpoint is nearest the
  segment's time middle. Splitting uses a stack, not recursion, so a huge unpunctuated run can't
  overflow it.
- **R3/R4 clarified in this spec** (they were ambiguous): ties between pauses, a single word over
  15 s, and what a short segment does when the forward merge would pass 15 s.
- **Abbreviations** live in the registry (`LANGUAGES[lang].abbreviations`, SPEC-001 updated) and
  `isSentenceEnd` checks them, ignoring case and leading quotes/brackets. bn/hi have none yet:
  no real bn/hi Whisper output has been seen (a visarga form like ডঃ wouldn't need one anyway).
  Fill from SPEC-180 findings. Because `isSentenceEnd` changed, SPEC-040's filler matching
  (which runs to the next sentence end) now also skips "Dr." — the right behaviour; the transcribe
  stage version wasn't bumped since no real filler phrase contains one.
- **Code-mixed text:** the project language decides. In a bn project an English "Dr." does end a
  sentence (bn has no abbreviations); revisit if SPEC-180 shows it happening.
- **No speech:** the stage fails with the Errors-table message, so the job stops here rather than
  in highlights. A missing or damaged `transcript.json` fails with "run transcribe again".
- **Known edge:** R3 can carve a tiny piece off next to a ~15 s neighbour; R4 then can't merge it
  either way, so a segment under 1 s can remain. The stage logs how many (counts only, never text).
- Checked on the recorded real whisper-cli output (`fixtures/recorded/transcribe/whisper-cli-1.9.5-en.json`,
  32 words): four sentence segments of 2.6–3.7 s, as expected. Real bn/hi audio waits for the
  fixtures (SPEC-180).
- No new dependency.

Tests:

- `segment/segment.test.ts`: every rule in bn, en and hi with hand-written words, plus a seeded
  600-word "messy" transcript per language (mixed lengths, enders, short and long pauses) for the
  invariants: IDs 0..n−1, contiguous, every word once, times and text from its words, ≤ 15 s,
  deterministic, input unchanged.
- `segment/index.test.ts`: the stage through the real runner: a valid `segments.json` for all three
  languages, missing/damaged transcript, no speech, settings key.
- `shared/languages.test.ts`: abbreviations, `.` and `॥` in bn/hi.
