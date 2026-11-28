# Fixtures

Test media and recorded responses, per language. **Videos are git-ignored** (size); JSON files
(recorded responses, golden outputs, reference transcripts) are committed.

```
fixtures/
  bn/  en/  hi/
    short.mp4               60–90 s, one speaker — used by integration tests (SPEC-030/040/090/100)
    monologue.mp4           3–5 min, studio            ┐
    podcast.mp4             3–5 min, two people        │ SPEC-180 evaluation set
    noisy.mp4               3–5 min, outdoor/phone     │ (5 per language)
    code-mixed.mp4          3–5 min, Banglish/Hinglish │
    lecture-music.mp4       3–5 min, music intro       ┘
    <name>.reference.txt    hand-corrected 2-minute reference transcript (SPEC-180)
  recorded/
    ffprobe/                real ffprobe JSON, file name replaced (SPEC-030 parser tests)
    transcribe/             SPEC-040 tests: whisper-cli-1.9.5-en.json is real whisper-cli -ojf
                            output (base model, TTS sample); openai-verbose-*.json follow OpenAI's
                            documented verbose_json shape (hand-written, not captured live yet)
    llm/                    SPEC-060 tests: map-{bn,en,hi}.json hold segments + one map answer;
                            hand-written in the model's answer shape, not captured live yet (--replay-llm later)
    faces/                  recorded face detections (SPEC-080 tests)
  eval/                     SPEC-180 matrix, results (committed) and runs (git-ignored); see eval/README.md
```

Evaluation videos must be at least 60 s long (ingest's minimum).

## Sources and licences

Only openly licensed material, or recordings you have clear permission to use. Record each one here:

| File | Language | Source | Licence / permission | Notes |
|---|---|---|---|---|
| `{bn,en,hi}/*.mp4` + `*.reference.txt` | bn, en, hi | Google FLEURS test split (`google/fleurs` on Hugging Face), Conneau et al. 2022 | CC-BY-4.0 | Built by `npm run build:fixtures` (SPEC-180). Exact sentences, times and seed are in `fleurs-manifest.json`. Read speech, not spontaneous. |
| `faces-src/sunita.jpg`, `faces-src/kalpana.jpg` | — | NASA official portraits of Sunita Williams and Kalpana Chawla (Wikimedia Commons) | Public domain (US Government work) | SPEC-080 test videos are built from these during the tests |

What the FLEURS-built fixtures don't cover (see SPEC-180 notes):
- **Podcast:** the second voice is the same reader pitch-shifted, because FLEURS has no speaker IDs.
- **Code-mixed:** whole sentences alternate between languages, not mixing inside a sentence like
  real Banglish or Hinglish.
- **Noisy:** synthetic pink noise through a phone-band filter.
- **Lecture with music:** a generated music intro.

## Getting the videos on a fresh clone

The videos are git-ignored. Rebuild exactly the same ones (same seed):
download `<code>.test.tsv` and `audio/<code>.test.tar.gz` for `bn_in`, `hi_in` and `en_us` from
`https://huggingface.co/datasets/google/fleurs/tree/main/data` into one folder, then run
`npm run build:fixtures -- --from <folder>` (about 1.2 GB download).
