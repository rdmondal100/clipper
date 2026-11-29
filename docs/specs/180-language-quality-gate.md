# SPEC-180: Language quality gate

| | |
|---|---|
| **Status** | Paused: tooling, fixtures and the en transcription run Done; the remaining runs, clip ratings and ADR-0007 will be done manually by the owner later (2026-11-29) |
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

- **Fixtures (2026-11-29, owner handed the project to the agent, see roadmap).** The 18 videos
  (6 per language, incl. `short`) are built from Google FLEURS (CC-BY-4.0) by
  `npm run build:fixtures` (`scripts/build-fixtures.ts`, plan and render in `scripts/fixtures/`,
  tested). Sentences are laid out sample-exact, so each `*.reference.txt` holds exactly the
  sentences in its `# range` and needs no hand correction. Sources and seed:
  `fixtures/fleurs-manifest.json`.
  - FLEURS has no speaker IDs, and all 920 bn test recordings are male. The podcast's second voice is
    the same pool pitch-shifted by about 3 semitones (timing kept). It tests turn-taking, not real
    voice variety.
  - Code-mixed alternates whole sentences (every 3rd from en; en mixes in hi). It's weaker than
    real mixing inside a sentence; record that next to the code-mixed results.
  - FLEURS transcripts have quirks (e.g. `1(এক)`, a digit plus its spelled-out form). They add a
    small CER to every transcriber equally, so comparisons still hold, but absolute numbers read a
    little high.
  - FLEURS WAVs are 32-bit float. `scripts/fixtures/wav.ts` converts them. On Windows, the build
    calls the system `tar.exe` (Git's GNU tar reads `C:` as a remote host).
- Human ratings: still open. With no native-speaker raters, the agent will run the sheet with an LLM
  judge plus its own review, labelled as a substitute (roadmap ownership note).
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
- **Matrix cut to what runs free on the build PC (2026-11-29).** whisper `large-v3` was dropped
  (too slow on the CPU-only PC; `large-v3-turbo` stands in), and so were the cloud entries (Groq
  transcription, Claude Haiku/Sonnet): there's no API key and no budget for paid runs. The results
  only compare local models. Add the cloud rows back to `fixtures/eval/matrix.json` once a key exists.
- **`--lang en[,hi]`** on both eval scripts runs one language at a time (owner: English first). A
  subset writes its own results files (`transcripts-en.md`, `clips-en.json`, `ratings-key-en.json`
  …), so it never overwrites the full table; a run without `--lang` writes the unsuffixed files.
- Smoke test (deleted afterwards, not committed): a 76 s English clip made with Windows TTS, run
  through whisper `base`. It scored 5.9% WER with `whisperPrompt` and 0.5% without it, both at RTF
  0.06. With the prompt, whisper dropped one sentence. Watch for this in the real runs.
- `loudness.test.ts` "skips a LIST chunk…" was already timing out at 5 s on full parallel runs
  before this spec (it does thousands of 7-byte reads). It now has a 30 s timeout.

- **Even speech levels (2026-11-29).** FLEURS recordings differ by ~40 dB (en/monologue had one
  sentence at -25 dBFS and the rest near -60). SPEC-040's -50 dBFS silence rule then dropped ~75% of
  the words and every model scored ~75% WER. `build:fixtures` now brings each sentence to -20 dBFS
  speech level (`normalizeSpeech` in `scripts/fixtures/wav.ts`, peaks capped at -1 dBFS). Timing is
  unchanged, so the references are identical. Delete `fixtures/eval/runs/` after a rebuild: the eval
  reuses each fixture's ingest.
- **Paused (2026-11-29, owner).** The en clip run was stopped by low memory: Ollama kept all three
  models loaded (~21 GB). Before any rerun set `OLLAMA_MAX_LOADED_MODELS=1`. Partial signs: qwen3:8b
  found no clips on en/noisy and en/code-mixed; llama3.1:8b none on en/code-mixed. The owner will run
  the remaining tests by hand later.
