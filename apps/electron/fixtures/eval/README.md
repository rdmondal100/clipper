# SPEC-180 evaluation

- `matrix.json` — what to compare. Each entry is a list of `npm run clip` options (SPEC-160); edit
  the model names to what you have installed. `"prompt": false` turns off `whisperPrompt`.
- `results/` — committed: `transcripts.{json,md}`, `clips.{json,md}`, `ratings-key.json`.
- `runs/` — git-ignored: the projects, transcripts and clips, and `runs/ratings/<lang>/` for raters.

```bash
npm run eval:transcripts -- --note "RTX 3060 12 GB"   # WER/CER + RTF per fixture × transcriber
npm run eval:clips                                    # clips per fixture × LLM + blind rating sheets
npm run eval:clips -- --score                         # after the raters filled their sheets
npm run eval:transcripts -- --lang en                 # one language; writes transcripts-en.{json,md}
```

Fixture videos and `<name>.reference.txt` files live in `fixtures/<lang>/` (see `../README.md`).
A reference may start with `# range 0:30-2:30` when it does not cover the first two minutes.
