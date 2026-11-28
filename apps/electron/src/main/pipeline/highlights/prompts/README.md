# Highlight prompts (SPEC-060)

Prompts are versioned files, not strings scattered in code. Changing a prompt means a new version
file (`map.v2.ts`) and a new `PROMPT_VERSION` in `index.ts`, so cached results rerun and the
snapshot tests show the diff.

- `map.v1.ts` — per-window instructions: rubric, 0–3 candidates, segment IDs only, write title and
  hook in `{{promptName}}`, code-mixing is normal; plus the retry and script-reminder suffixes.
- `rank.v1.ts` — pick the best `{{clipCount}}` with topic variety.
- `examples.v1.ts` — one short synthetic example per language (bn, en, hi), so small models see the
  expected script.
- `index.ts` — `renderMapPrompt`, `renderRankPrompt`, `PROMPT_VERSION`.

They are `.ts`, not `.md`, because the CLI runs under `tsx` (no `?raw` imports) and the app bundles
main into `out/` (see SPEC-060 implementation notes).

Placeholders use `{{name}}`. Instructions are in English; transcripts stay in their own script
(SPEC-001 R15). Snapshots of the rendered map prompt live in `__snapshots__/`.
