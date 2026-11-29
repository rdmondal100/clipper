# SPEC-150: Review editor

| | |
|---|---|
| **Status** | In progress: backend Done; review page built and typechecked, not yet checked in the running app (needs a finished project, which needs an LLM) |
| **Milestone** | M4 |
| **Depends on** | SPEC-070, SPEC-080, SPEC-090, SPEC-100, SPEC-120, SPEC-130 |
| **Code** | `src/main/pipeline/project/edits.ts`, `src/main/clips/` (IPC service), `src/renderer/src/pages/ReviewPage.tsx`, `components/review/*` |

## Goal

This is where creators judge the product: see why each clip was picked, fix edges and captions in
seconds, and export only what they like.

## Non-goals

- Feedback to the model ("find more like this"): v1 only logs the keep/discard choice locally (R10).
- Free-form editing (cuts inside a clip, B-roll, music).
- Undo history beyond "reset this clip to the original".

## Design

**Edits never touch pipeline outputs.** Snap rewrites `stages/clips.json` whenever it reruns, so
user edits live apart, one file per clip: `edits/<clipId>.json` (`ClipEditsSchema`):

```ts
{ schemaVersion: 1,
  start?: number; end?: number;            // trimmed edges, source timeline (R2)
  words?: Word[];                          // edited caption words on clip time (R3)
  captionStyle?: string;                   // SPEC-090 style id
  layout?: "auto" | "fill" | "split" | "fit-blur"; // SPEC-080 override
  status?: "kept" | "discarded";           // R10
  updatedAt: string }
```

- `readEffectiveClip(paths, clipId, log)` returns the `clips.json` clip with its edits applied.
  The runner hashes per-clip stages with the **effective** clip, and reframe, captions and render
  read it. So an edit reruns exactly that clip's per-clip stages, and nothing else (SPEC-020).
- Re-render is a job (SPEC-120) of the new kind `"clips"` with `clipIds`. It runs the normal
  pipeline limited to those clips: whole-project stages are cached, the edited clip's per-clip
  stages rerun.
- Export copies the chosen clips' rendered files (every preset), plus a `clips.txt` with each
  title, hook and hashtags-ready text in the project language, into a folder the user picks
  (default `Videos/Clipper/<project name>`). Never into the source video's folder without asking.

**IPC (SPEC-130 style, results not throws):**

| Channel | Request | Response |
|---|---|---|
| `clip:get` | `{ projectId, clipId }` | `Result<{ clip: ClipDetail }>` |
| `clip:update` | `{ projectId, clipId, patch }` | `Result<{ clip: ClipDetail }>` |
| `clip:reset` | `{ projectId, clipId }` | `Result<{ clip: ClipDetail }>` |
| `clip:rerender` | `{ projectId, clipIds }` | `Result<{ job: Job }>` |
| `clip:export` | `{ projectId, clipIds, folder? }` | `Result<{ folder: string; files: number }>` |

`ClipDetail` = the effective clip, the original edges, the clip's words (clip time), caption pages
(SPEC-090 builder), the reframe plan, the loudness windows for ±10 s around the clip, the proxy
and rendered file URLs (`media://`), the resolved style and layout, `edited: boolean`, and `stale:
boolean` (edits newer than the rendered file).

## Layout

One page, `ReviewPage`, reached from a project's clip list. It must work on a 1366×768 screen.

- **Left, clip list** (sorted by score): thumbnail, title (in `lang`), duration, score, flags
  ("starts mid-thought", "edited", "needs re-render"), and the LLM's English `reason` in a tooltip.
  Keep/discard toggles.
- **Centre, preview**: the 480p proxy played from the clip's start to its end, cropped live to
  9:16 with the reframe path (CSS transform from the same keyframes, `xAt`). Captions are drawn
  over it as HTML in the clip's style, with the active word lit. Edits show instantly with no
  render.
- **Below, trim bar**: the loudness waveform for ±10 s around the clip, word ticks, and in/out
  handles that snap to word boundaries (R2). The clip's transcript sits under it with the playing
  word highlighted. Click a word to seek.
- **Right, inspector**: caption pages as editable text (R3), style picker, layout picker
  (auto / fill / split / fit-blur), "Reset clip", "Re-render", "Export selected".

## Rules

- R1. Every change saves at once (debounced 400 ms) through `clip:update`. There is no save button.
- R2. **Trim snaps to words.** A dragged edge snaps to the nearest word boundary: a start lands at
  that word's start − 0.15 s (not before the previous word's end + 0.02), an end at the word's end
  + 0.30 s (not after the next word's start − 0.02), as in SPEC-070 R1/R2. The length must stay
  between the project's `minSec` and `maxSec`; out of range, the handle stops and says why.
- R3. **Caption edits keep timing.** The edited page text is aligned word by word with the old
  page (an edit-distance alignment on words). Unchanged words keep their times. Replaced or
  inserted words share the time between their unchanged neighbours, split by grapheme count.
  Deleted words vanish. Text is NFC-normalized and split on whitespace; no word is ever cut
  (SPEC-001).
- R4. Caption inputs set `lang` on the element and use the bundled caption fonts, so Bangla/Hindi
  typing looks like the burned-in result.
- R5. **Keyboard**: Space play/pause, J/K/L back/pause/forward, I/O set in/out at the playhead
  (snapped, R2), ←/→ previous/next word, ↑/↓ previous/next clip, E export selected, R re-render.
  Shortcuts are off while a text field has focus.
- R6. **Stale renders**: a clip whose edits are newer than its rendered file shows "needs
  re-render". Export of a stale clip asks to re-render first, or export the old file.
- R7. **Reset** deletes the clip's edits file; the clip goes back to the pipeline's version.
- R8. **Layout override** (`fill`/`split`/`fit-blur`) is applied by reframe. `split` without two
  people falls back to `fill` with a note in the inspector. `auto` = SPEC-080's choice. The
  per-clip face reaction choice for game streams is SPEC-085 R10.
- R9. **Paths**: IPC takes project IDs and clip IDs only; files are resolved in main. Exported
  file names stay ASCII (SPEC-100 R6); titles go in `clips.txt` (UTF-8 with BOM).
- R10. Keep/discard is stored in the edits file and shown in the list. Export defaults to the
  kept clips. Nothing is sent anywhere.

## Errors

| Case | Behaviour |
|---|---|
| Project or clip not found | `{ ok: false, message }`; the page shows "This clip is gone" with a link back |
| Edit makes the clip too short/long | rejected by `clip:update` with the limits in the message; the handle never gets there in the UI |
| Proxy missing | preview says "Preview needs the project's video. Run the project again." (no crash) |
| Export folder not writable | message with the folder name; nothing half-copied (copy to `.tmp`, rename) |

## Acceptance criteria

- [x] Editing one clip (trim, caption, style, layout) then re-rendering reruns only that clip's
      per-clip stages, and only its files change (integration with fake stages, file hashes).
- [x] `readEffectiveClip` applies each edit field, and the runner's hash for that clip changes
      while other clips' don't (unit).
- [x] Trim snapping follows R2 in bn, en and hi word arrays, including the min/max length stops
      (unit).
- [x] Caption retiming keeps unchanged words' times and spreads edited ones by graphemes, with no
      word ever split (unit, bn/en/hi incl. conjuncts).
- [x] Export copies every preset file of the chosen clips plus `clips.txt`, atomically (unit with a
      temp folder).
- [x] IPC channels are declared in `shared/types.ts`, registered in `ipc.ts`, and return results,
      never throws (existing IPC contract test extended).
- [ ] The review page renders 10 clips at 1366×768 without horizontal scrolling, and every control
      works by keyboard (checked in the running app, screenshots in the notes).
- [ ] A Bangla caption edit with a conjunct looks the same in the preview and in the exported
      frame (checked by eye, screenshots in the notes).

## Implementation notes

(filled in when done)
