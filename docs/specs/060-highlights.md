# SPEC-060: Find highlights with an LLM

| | |
|---|---|
| **Status** | Done, except the live recorded responses (no Ollama on the build PC, see Implementation notes) |
| **Milestone** | M1 |
| **Depends on** | SPEC-001, SPEC-050, SPEC-110, ADR-0003 |
| **Code** | `src/main/pipeline/highlights/` (`windows.ts`, `prompts/`, `validate.ts`, `rank.ts`, `index.ts`) |

## Goal

Pick the best standalone moments from a transcript of any length, with any model from a 7B local
model to a large cloud model, in Bangla, English or Hindi.

## Non-goals

Vision models looking at frames. Learning from what users posted (later).

## Inputs and outputs

- In: `segments.json`, `loudness.json`, project settings `{ clipCount (default 10), minSec (20),
  maxSec (60), contentType? }`, an injected `ai: StructuredAI` (SPEC-110).
- Out: `stages/candidates.json` (`CandidatesSchema`):

```ts
{
  schemaVersion: 1, promptVersion: string, provider: string, model: string,
  candidates: Array<{
    id: string;                       // "c01".."cNN" in final rank order
    startSegmentId: number; endSegmentId: number;
    start: number; end: number;       // from segment times (before snapping)
    title: string; hook: string;      // project language, native script
    reason: string;                   // English, shown in the review UI
    scores: { hook: number; standalone: number; payoff: number; emotion: number; clarity: number }; // 1..10
    total: number;                    // 0..100, see R7
    windowIndex: number;
  }>,
  warnings: string[],
  usage: { calls: number; inputTokens: number; outputTokens: number }
}
```

## Rules

> SPEC-200 extends this stage: user timestamps come first and the result is topped up to `clipCount` with low-score fillers.

**Windows (map-reduce so any length works)**

- R1. Split segments into windows by **token budget**, not minutes:
  `estimatedTokens = chars / LANGUAGES[lang].charsPerToken`. Budget per window =
  `min(provider.contextTokens × 0.5, 6000)` minus the prompt's own size. (Bangla/Hindi windows hold
  fewer minutes than English ones; that's expected.)
- R2. Consecutive windows overlap by about 60 s of segments, so a moment on a border isn't lost.
- R3. Each segment is sent as `[id] text` on its own line, with its duration: `[142] (6.1s) …`.

**Map call (one per window)**

- R4. Ask for 0–3 candidates per window, each `startSegmentId`..`endSegmentId` lasting between
  `minSec` and `maxSec`, using the rubric: hook (first 3 seconds grab attention), standalone (makes
  sense without the rest of the video), payoff (ends on a conclusion/punchline), emotion, clarity.
- R5. Prompt rules (from SPEC-001): instructions in English; transcript in its original script;
  "Write `title` and `hook` in {promptName}, the language of the video. Speakers often mix in
  English words; that is normal." Prompts live in versioned files (`prompts/map.v1.ts`,
  `rank.v1.ts`) plus one short example per language (`examples.v1.ts`). `promptVersion` is part
  of the stage input hash.
- R6. Validate each candidate (`validate.ts`): IDs exist in this window, `start ≤ end`, duration
  within `[minSec × 0.8, maxSec × 1.2]` (snapping adjusts later), scores are integers 1–10, title
  and hook non-empty. Titles over 60 graphemes and hooks over 120 are truncated grapheme-safely.
  Invalid candidates are dropped. If a window returned candidates but all were invalid, retry once
  with the list of errors appended. If it fails again, the window yields nothing and a warning is
  recorded — the job continues.
- R7. `total = 10 × (0.30 hook + 0.25 standalone + 0.20 payoff + 0.15 emotion + 0.10 clarity)`,
  plus a loudness bonus of up to ±5 points (z-score of the clip's mean RMS against the whole video,
  clamped), clamped to 0..100.
- R8. Script check on titles: if a `bn`/`hi` title contains no native-script letters, retry that
  window once with a reminder; then keep it with a warning.

**Merge and rank**

- R9. Remove duplicates: if two candidates overlap by more than 50% of the shorter one, keep the
  higher `total`.
- R10. If more than `2 × clipCount` candidates remain, make one rank call with a compact list
  (index, title, hook, total, first segment text) asking for the best `clipCount` with topic
  variety. Validate the returned indices; on failure fall back to sorting by `total`.
- R11. Final list: at most `clipCount`, sorted by rank, ids `c01…`.
- R12. Temperature 0.2. Sum token usage from every call into `usage`.

## Language notes

- `charsPerToken` drives window size (R1).
- Titles/hooks native script (R5, R8); `reason` in English for the v1 UI.
- One example per language in the prompt, so small models see the expected script.

## Errors

| Case | Behaviour |
|---|---|
| Provider unreachable | Stage fails with SPEC-110's message (e.g. "Ollama isn't running") |
| Context overflow error | Shrink the window budget by 30% and retry that window (max 2 times) |
| Zero candidates overall | Stage succeeds with a warning: "No clips found — try a stronger model" |

## Acceptance criteria

- [x] Window builder: for the same 30-minute synthetic transcript, bn produces more windows than en;
      no window exceeds its budget; windows overlap.
- [x] A fake AI returning an invalid ID then a valid answer produces a valid candidate after one retry.
- [x] Out-of-range durations are dropped; long titles are truncated without splitting graphemes.
- [x] Duplicates (>50% overlap) are removed.
- [x] With 25 candidates and `clipCount` 10, a rank call is made; a bad rank answer falls back to
      sorting by total.
- [x] Prompt snapshot tests: the rendered map prompt for each language fixture matches the stored
      snapshot (catches accidental prompt edits).
- [ ] Recorded real responses (one per language, from a local model) parse and validate.
- [x] `usage` sums all calls.

## Test plan

- Unit tests with a fake `StructuredAI` that replays responses from `fixtures/recorded/llm/`.
- Real-model quality is judged in SPEC-180, not in unit tests.

## Open questions

- Should `contentType` (podcast, lecture, religious talk, tutorial, vlog) change the rubric weights?
  Start with prompt wording only.

## Implementation notes

API (no Electron):

- `createHighlightsStage({ ai })` → `Stage` (`version: 1`). `settingsKey`: language, clipCount,
  minSec, maxSec, contentType, `promptVersion`, provider id, model and `contextTokens` (it changes
  the windows). Registered in `createPipeline`; without an `ai` the stage fails with
  "Highlights need an LLM…" (the CLI already refuses to start without `--llm`).
- `windows.ts`: `buildWindows(segments, lang, budget)`, `windowBudget(contextTokens, promptTokens)`,
  `estimateTokens` (code points ÷ `charsPerToken`), `segmentLine`. `validate.ts`:
  `validateCandidates`, `lacksNativeScript`. `rank.ts`: scoring, `dedupe`, `applyRankPicks`, `finalize`.

Decisions and gotchas:

- **Prompts are `.ts` files, not `.md`** (R5 updated). The CLI runs under `tsx`, which can't import
  `?raw`, and electron-vite bundles main into `out/`, so `.md` files read from disk would need
  packaging. A string per versioned file keeps the same rule: a prompt change is a new `map.vN.ts`
  plus a bump of `PROMPT_VERSION` (`"map.v1+rank.v1"`), which is in the input hash. Snapshots are in
  `prompts/__snapshots__/map.{bn,en,hi}.txt`.
- **R1 budget floor:** `windowBudget` never goes below 300 tokens, so a tiny context still advances.
  A single segment over budget gets a window of its own.
- **R2 overlap:** the next window starts at the first segment starting within 60 s of the previous
  window's end, but never steps back past half the window, so short windows still move forward.
- **R6/R8 retries:** at most one retry for invalid answers (all candidates invalid, or the
  provider's `invalid-output`) and one for the script check; each window makes at most 3 map calls.
  If the script retry comes back empty or invalid, the first answer is kept with the script warning.
  Partly valid answers are kept without a retry.
- **R7 loudness bonus** = `clamp(5 × z, −5, 5)`, z = (clip's mean dBFS − video mean) ÷ video std, over
  the 0.5 s windows the clip covers. Flat audio gives 0. Totals are rounded to one decimal.
- **R10:** picks must be in range and unique, otherwise the whole answer is rejected. A valid but
  short answer is topped up by total. The rank call's failure (any kind) falls back with a warning;
  map-call failures other than overflow/invalid-output (unreachable, auth, rate limit) fail the stage
  with SPEC-110's message.
- **Errors, context overflow:** the shrunk budget is 70% of the smaller of the current budget and
  the window's estimated size, so it really splits even when our estimate was low. A window still
  overflowing after two shrinks is skipped with a warning.
- Logs carry counts only; titles and warnings never include transcript text.
- `maxOutputTokens`: 2048 per map call, 512 for the rank call.

**Not done:** "Recorded real responses … from a local model". `fixtures/recorded/llm/map-{bn,en,hi}.json`
are hand-written in the shape a model returns (segments + response), and the test parses and
validates them. Ollama isn't installed on the build PC; capture one live answer per language with a
7–9B model before SPEC-180 and replace these files (keep the same shape). `--replay-llm` in the CLI
is SPEC-160's M1 part.
