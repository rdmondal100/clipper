# SPEC-180: Language quality gate

| | |
|---|---|
| **Status** | In progress: tooling Done; fixtures, runs, ratings and ADR-0007 wait for the owner (see Implementation notes) |
| **Milestone** | M1.5 |
| **Depends on** | M1 complete (SPEC-030 … SPEC-110) |
| **Code** | `apps/electron/scripts/eval-transcripts.ts`, `eval-clips.ts`, `scripts/eval/`, `fixtures/eval/` |

## Goal

Decide, with numbers, which transcription models and LLMs are good enough for Bangla, English and
Hindi, and what the defaults should be. This is the go/no-go for "local-first" in each language.

## Fixtures (5 per language, 3–5 min each)

| # | Kind | Why |
|---|---|---|
| 1 | One speaker, studio | baseline |
| 2 | Two-person podcast | turn-taking, overlaps |
| 3 | Outdoor / noisy / phone mic | robustness |
| 4 | Heavy code-mixing (Banglish / Hinglish) | the real-world norm |
| 5 | Lecture or religious talk with music intro | long pauses, music hallucinations |

Use your own recordings or content with clear permission/licence; record the source and licence in
`fixtures/README.md`. For each fixture, hand-correct a 2-minute reference transcript.

## Measurements

1. **Transcription accuracy** (`eval-transcripts.ts`): WER for en; **CER** for bn and hi (spacing in
   Indic text varies, so character error rate is fairer). Normalize (NFC, lowercase Latin, strip
   punctuation) before scoring.
2. **Speed**: real-time factor on the reference PCs (note CPU, GPU, VRAM).
3. **Clip quality** (`eval-clips.ts` + a rating sheet): for each LLM, generate clips for every
   fixture; rate each clip blind (you + one native speaker per language): "Would you post this?"
   yes/no, and title quality 1–5.
4. **Model language check** from SPEC-110 R7 for each LLM.

## Matrix

- Transcription: whisper.cpp `small`, `medium`, `large-v3-turbo`, `large-v3`; one or two cloud
  providers (e.g. Groq Whisper large-v3 and turbo).
- LLMs: 2–3 local 7–9B instruct models via Ollama, one 12B+ local model if hardware allows, one
  small cloud model, one strong cloud model.
- Also test: `whisperPrompt` on vs off (SPEC-040 R2); VAD on vs off.

## Tooling (run from `apps/electron`)

The scripts drive the same pipeline as `npm run clip` (SPEC-160), so what is measured is what ships.

- **Matrix**: `fixtures/eval/matrix.json` (parsed with Zod). Every entry is a list of `npm run clip`
  options, checked by the CLI's own parser:
  ```json
  {
    "transcribers": [{ "args": ["--whisper-model", "small"] }, { "args": ["--whisper-model", "small"], "prompt": false }],
    "clipTranscriber": { "args": ["--whisper-model", "large-v3-turbo"] },
    "clipArgs": ["--clips", "5"],
    "llms": [{ "args": ["--llm", "ollama:<model>"] }, { "args": ["--llm", "anthropic:<model>"] }]
  }
  ```
  `"prompt": false` runs that transcriber without `whisperPrompt`. `clipTranscriber` (default: the
  registry's `recommendedWhisperModel`) makes the transcripts for the clip runs.
- **Fixtures** are found by name: `fixtures/<lang>/<name>.mp4` for the five names in
  `fixtures/README.md`. Missing ones are skipped and listed.
- **Reference transcript** `fixtures/<lang>/<name>.reference.txt`: plain text, UTF-8. An optional
  first line `# range 0:30-2:30` (m:ss or seconds) says which part of the video it covers;
  without it the range is 0:00–2:00. Hypothesis words whose midpoint falls inside the range are
  scored.
- **Scoring**: the registry's `evalMetric` picks WER (`en`) or CER (`bn`, `hi`). Both sides are
  NFC-normalized, Latin lowercased, punctuation and symbols (incl. `।` `॥`) removed, whitespace
  collapsed; ZWJ/ZWNJ are kept (SPEC-001). CER counts Unicode code points with all spaces removed.
  Error = Levenshtein edits / reference length.
- `npm run eval:transcripts`: per fixture, ingest once, then for every matrix transcriber
  `--force transcribe`; RTF = transcribe wall time / video duration. Writes
  `fixtures/eval/results/transcripts.json` and `transcripts.md` (the first Results table, with
  CPU/RAM noted; `--note "<GPU…>"` adds the rest).
- `npm run eval:clips`: per fixture, transcribe once with `clipTranscriber`, then for every LLM run
  the rest of the pipeline and copy the exports aside. Also runs the SPEC-110 R7 language check per
  LLM. Then writes a blind rating sheet per language, `fixtures/eval/runs/ratings/<lang>/ratings.csv`
  (UTF-8 with BOM so Excel shows Bangla/Hindi), next to the clips renamed to shuffled IDs
  (`r001.mp4`…). The ID → LLM key is `fixtures/eval/results/ratings-key.json`; raters get only the
  `ratings/<lang>/` folder.
- Raters fill `would_post` (`y`/`n`) and `title_1_5`; each rater saves a copy named
  `ratings*.csv` in the same folder. `npm run eval:clips -- --score` reads every copy and writes
  `fixtures/eval/results/clips.md` (the second Results table).
- `fixtures/eval/runs/` (projects, clips) is git-ignored; `fixtures/eval/results/` is committed.

## Decision rules (starting thresholds — adjust if they prove unrealistic)

- Default transcription per language = the cheapest/fastest option with clean-audio error
  ≤ 12% WER (en) / ≤ 15% CER (bn, hi).
- Default local LLM per language = highest "would post" rate. If no local model reaches 30%
  "would post" for a language, onboarding recommends a cloud model for that language and says why.
- Update the registry (`recommendedWhisperModel`, `charsPerToken`, `hallucinations`, thresholds in
  `checkTranscriptScript`) with what you measured.

## Output

- A filled-in results table in this spec (below).
- `docs/decisions/0007-default-models-per-language.md`.

## Acceptance criteria

- [x] Tooling: scoring (bn, en, hi fixtures), reference parsing, matrix parsing, blind rating sheet
      and score tables are unit-tested; `eval:transcripts` and `eval:clips` run the real pipeline
      (`eval:clips` checked with fake stages only until an LLM is on the build PC).
- [ ] 15 fixtures with reference transcripts and licences recorded.
- [ ] Results table filled for every cell of the matrix that the hardware can run.
- [ ] ADR-0007 written; registry and SPEC-155 profile table updated.

## Results

| Language | Transcriber | WER/CER | RTF | Notes |
|---|---|---|---|---|
| bn | | | | |
| en | | | | |
| hi | | | | |

| Language | LLM | Would post % | Title 1–5 | Lang check | Notes |
|---|---|---|---|---|---|
| bn | | | | | |
| en | | | | | |
| hi | | | | | |

## Implementation notes

- **Only the tooling is done (2026-11-29).** The build PC has no fixture videos, reference transcripts,
  LLM or raters yet. Next steps for the owner:
  1. Put the 15 videos and their references in `fixtures/<lang>/` and fill in the licence table in
     `fixtures/README.md`.
  2. Change the model names in `fixtures/eval/matrix.json` to the ones you have.
  3. Run `npm run eval:transcripts`, then `npm run eval:clips`.
  4. Give each rater their `fixtures/eval/runs/ratings/<lang>/` folder, then run
     `npm run eval:clips -- --score`.
  5. Paste `fixtures/eval/results/*.md` into the Results tables above and write ADR-0007.
- Code: `scripts/eval/score`, `matrix`, `ratings` and `report` are pure and unit-tested. `drive`,
  `runTranscripts` and `runClips` are tested with fake stages. The entry files are
  `scripts/eval-transcripts.ts` and `scripts/eval-clips.ts`. No new dependency.
- The scripts call `runClip` (SPEC-160) in-process, so the eval uses the CLI's own checks for
  binaries, models and keys. `llmConfig` and `llmKey` are now exported from `scripts/cli/run.ts` for
  the language check.
- Prompt off: the transcriber is wrapped so it drops `prompt`, and `+no-prompt` is added to its id so
  the transcribe cache keeps the two runs apart.
- Every transcriber run uses `--force transcribe`; a cached transcript would give an RTF near 0.
  Clip runs pass the `clipTranscriber` options again with every LLM. Otherwise the transcribe
  settings key would change and the fixture would be transcribed again.
- Registry: new field `evalMetric` (`wer` for en, `cer` for bn/hi; the SPEC-001 table is updated).
  The eval schemas (`EvalMatrixSchema`, `EvalClipRunsSchema`, `EvalRatingKeySchema`) are in
  `src/shared/schemas.ts` with the rest.
- Scoring: apostrophes are removed rather than turned into spaces, so "it's" stays one word.
- **VAD on vs off is not measured yet.** whisper-cli's VAD needs a separate VAD model and a flag that
  SPEC-040 doesn't pass. Adding it is a SPEC-040 change. After that, the matrix can get a VAD entry.
- Fixture videos must be at least 60 s long (SPEC-030's ingest minimum).
- Smoke test (deleted afterwards, not committed): a 76 s English clip made with Windows TTS, run
  through whisper `base`. It scored 5.9% WER with `whisperPrompt` and 0.5% without it, both at RTF
  0.06. With the prompt, whisper dropped one sentence. Watch for this in the real runs.
- `loudness.test.ts` "skips a LIST chunk…" was already timing out at 5 s on full parallel runs
  before this spec (it does thousands of 7-byte reads). It now has a 30 s timeout.

