# SPEC-210: Edit document v2, undo/redo, autosave and recovery

| | |
|---|---|
| **Status** | Ready |
| **Milestone** | M7 |
| **Depends on** | ADR-0010, SPEC-150, SPEC-020 |
| **Code** | `src/shared/schemas.ts`, `src/shared/timeMap.ts`, `src/main/pipeline/project/edits.ts`, `src/main/clips/` |

## Goal

Replace the flat v1 edits file with a track-based document that can hold cuts and layers, and
give every clip undo/redo that survives a restart. No visible feature change yet besides
undo/redo in the existing review page.

## Non-goals

- New editing UI (SPEC-230+), rendering of new track types (SPEC-220).

## Inputs and outputs

- `ClipEditsV2Schema` in `schemas.ts` (shape in ADR-0010). `ClipEditsSchema` v1 stays for reading.
- `src/shared/timeMap.ts`: `toSource(main, t)`, `toEdited(main, s)`, `editedDuration(main)`,
  `wordsInEdited(main, words)`.
- `edits.ts`: `readEdits` returns v2 (migrating v1), `applyOperation(doc, op)`, `undo`, `redo`.
- `edits/<clipId>.history.jsonl`: one operation per line `{ id, batchId?, at, patch, inverse }`.
- IPC (SPEC-130 style): `clip:apply { projectId, clipId, op }`, `clip:undo`, `clip:redo` →
  `Result<{ clip: ClipDetail; canUndo; canRedo }>`. `clip:update` stays as a thin wrapper.

## Rules

- R1. A v1 file reads as v2: `main = [{ srcStart: start ?? clip.start, srcEnd: end ?? clip.end }]`,
  other fields mapped 1:1. Reading never rewrites the file.
- R2. Segments are ordered, non-overlapping in edited time, each ≥ 0.2 s, edges never inside a
  word (SPEC-150 R2 check reused).
- R3. Total edited duration stays within the project's `minSec`–`maxSec`; a violating operation is
  rejected with the SPEC-150 messages.
- R4. Words are stored in source time; a cut hides words outside every segment; caption pages are
  rebuilt on edited time.
- R5. Undo/redo stack per clip, cap 200, persisted; operations with the same `batchId` undo as one.
- R6. The document is written atomically ≤ 500 ms after the last change; after a crash, the last
  written document and history load with no error.
- R7. Reset (SPEC-150 R7) deletes the document and its history.
- R8. Keyboard: Ctrl+Z undo, Ctrl+Shift+Z / Ctrl+Y redo (off while a text field is focused).

## Language notes

Words keep NFC text and ZWJ/ZWNJ untouched through migration and cuts; tests use bn/en/hi words.

## Errors

| Case | Behaviour |
|---|---|
| Corrupt document | logged, clip falls back to the pipeline version, UI says "edits couldn't be read" with Reset |
| Corrupt history line | history truncated at that line; document still loads |
| Invalid operation | `{ ok: false, message }`, document unchanged |

## Acceptance criteria

- [ ] v1 fixtures (each field set) migrate to the expected v2 (unit).
- [ ] `timeMap` round-trips for 1, 2 and 5 segments incl. edges (unit, property-style).
- [ ] Cutting a middle segment hides exactly its words; pages rebuild for bn/en/hi (unit).
- [ ] R2/R3 rejections (unit).
- [ ] Undo/redo of 3 ops and of a batch; history reloads after restart (unit with temp dir).
- [ ] Runner hash for an edited clip changes, other clips' don't (existing test extended).
- [ ] IPC channels declared, registered, never throw (contract test extended).

## Test plan

`edits.test.ts`, `timeMap.test.ts`, `clips/service.test.ts`, IPC contract test. Temp folders, no
Electron.

## Open questions

- Should history be pruned on export? (Proposal: no, cap is enough.)

## Implementation notes
