# SPEC-085: Gaming live stream and face reaction placement

| | |
|---|---|
| **Status** | Done, except the manual check in the running app (owner) |
| **Milestone** | M2 / M4 |
| **Depends on** | SPEC-080, SPEC-090, SPEC-100, SPEC-130, SPEC-140, SPEC-150 |
| **Code** | `src/shared/facecam.ts`, `src/main/pipeline/reframe/`, `src/main/pipeline/render/ffmpegArgs.ts`, `src/main/pipeline/captions/`, `src/main/media/frame.ts`, `src/renderer/src/pages/NewProjectPage.tsx`, `src/renderer/src/components/FacecamBoxPicker.tsx`, `src/renderer/src/components/review/` |

## Goal

Creators clipping a game stream choose where their face reaction (the webcam) goes in every
short: stacked on top, stacked at the bottom, a small bubble in a corner, or not at all. When the
webcam can't be found automatically, they mark it with a box on a frame of the video. Added
2026-11-30 at the owner's request.

## Non-goals

- Hiding the webcam overlay that is part of the gameplay picture itself.
- Round or animated bubbles, cam zoom, or a different cam position for parts of one clip.
- A webcam that moves during the stream (the box is one rectangle for the whole video).
- An app-wide default in Settings (the owner chose project + per clip).

## Inputs and outputs

- `ProjectSchema.settings.contentType` gains `"gaming"` ("Gaming live stream").
- `ProjectSchema.settings.facecam?: { placement: FacecamChoice; box?: { x, y, w, h } }`, where
  `FacecamChoice = FacecamPlacement | "none"` and
  `FacecamPlacement = "top" | "bottom" | "top-left" | "top-right" | "bottom-left" | "bottom-right"`.
  The box is normalized to the source frame (0–1, inside the frame). Set only for gaming projects.
- `ClipEditsSchema.facecamPlacement?: FacecamChoice`: the per-clip override (SPEC-150).
- `ReframeSchema.layout` gains `"gameplay"`, and the file gains an optional `placement:
  FacecamPlacement` for `facecam`. Absent `placement` = `"top"`, so SPEC-080 files keep their
  meaning and `schemaVersion` stays 1.
- IPC `media:frame`: `{ sourcePath, at }` (`at` = 0–1 of the duration) →
  `Result<{ dataUrl, width, height }>` (a 960-px-wide JPEG data URL, and the source size).
- `ClipPatch` / `clip:update` gain `facecamPlacement?: FacecamChoice | "project"` (`"project"`
  removes the override). `ClipDetail` gains `facecamPlacement` (the override, or `"project"`) and
  `gaming: boolean` (the project is a gaming one).
- `src/shared/facecam.ts` holds the output geometry (`facecamPanels`) and the caption anchor
  (`captionAnchor`), shared by render, captions and the review preview so they can't drift.

## Rules

- R1. **Gaming setting.** Picking "Gaming live stream" in New Project shows a "Face reaction"
  card: placement (default Top) and "Find the webcam": Automatic (default) or "Mark it myself".
  Placement None hides the webcam finder. Other kinds of video save no `facecam`.
- R2. **Which placement a clip uses.** The clip's `facecamPlacement` if set, else the project's
  `facecam.placement`. If neither is set, reframe behaves exactly as SPEC-080 (R13), so non-gaming
  projects don't change. A layout override other than `auto`/`facecam` (Follow face, Two people,
  Whole frame) wins over the placement.
- R3. **Finding the cam in gaming mode.** The marked box, when there is one, is used without
  detection (so it also works when the face model is missing). Otherwise SPEC-080 R11 runs; if it
  finds nothing, a looser rule runs because the user said this is a game stream: the most present
  track that is in ≥ 50% of samples, small (median width < 0.15 of the frame) and still (centre
  moves < 0.03), anywhere in the frame. Still nothing → `gameplay` and one warning per run:
  "No webcam found in clip <id>; it shows gameplay only. Mark the webcam in the project to fix
  this."
- R4. **Placement `none`** → layout `gameplay`: one static, full-height 9:16 crop, centred.
- R5. **Crops** (source pixels, even sizes, inside the frame). The cam crop has the panel's aspect:
  27:16 when stacked, 4:3 in a corner. From a detected face it's centred on the face with width
  3.4 × face width (as SPEC-080 R12). From a marked box it's the largest crop of that aspect
  inside the box, centred on it. The game crop is the stacked panel's aspect (1080:1280),
  full-height, centred when stacked, and a full-height 9:16 centred crop for corners. Crops are
  always `[cam, game]`.
- R6. **Output geometry** (1080×1920; `facecamPanels` scales to the preset):
  - top: cam 1080×640 at y 0, game 1080×1280 below (SPEC-080 R12).
  - bottom: game 1080×1280 at y 0, cam 1080×640 at y 1280.
  - corners: game fills 1080×1920; cam bubble 400×300 with a 4-px white border inside it, 40 px
    from the side. The top corners sit at y 180 (below the platforms' top UI). The bottom corners
    sit just above the caption safe bottom: y = H − safeBottom − 300.
- R7. **Captions** (`captionAnchor`): top → under the cam panel (SPEC-080 R14); bottom → bottom
  edge 40 px above the cam panel (y 1240); top corners and gameplay → the normal bottom safe area;
  bottom corners → bottom edge 40 px above the bubble.
- R8. **Render** (`layoutFilter`): top/bottom stack the scaled crops in order with `vstack`;
  corners overlay the bordered bubble (`scale`, then `pad` in white) on the scaled game crop;
  `gameplay` is a static crop plus scale.
- R9. **Preview** (SPEC-150 `ClipPreview`) draws the same panels and caption anchor from
  `src/shared/facecam.ts`.
- R10. **Review editor.** The inspector shows "Face reaction" (Project default + the 7 choices)
  when the project is gaming or the clip's layout is `facecam`/`gameplay`. Changing it marks the
  clip stale like the other edits; Re-render applies it.
- R11. **Cache.** Reframe's `settingsKey` includes the project's `facecam`, and the rules version
  goes to 2. Clip edits already reach the per-clip hash (SPEC-150). Render's version bumps.
- R12. **Frame for marking.** `media:frame` runs ffprobe for the duration and ffmpeg for one frame:
  `-ss <t> -i <src> -frames:v 1 -vf scale=960:-2 -q:v 4 -y <temp>.jpg`, then reads the file back as a
  data URL and deletes it. The picker offers frames at 20/40/60/80% ("Another frame"). The source
  path is checked to exist and be a file.
- R13. **Highlights.** `gaming` names the video "a gaming live stream" in the map prompt, and the
  prompt adds: favour big reactions, wins, fails and funny moments.

## Language notes

The UI strings are English (UI language is M6). Titles and hooks are still in the video's language.
The gaming prompt line is English instruction text like the rest of the prompt; prompt tests cover
bn, en and hi.

## Errors

| Case | Behaviour |
|---|---|
| `media:frame` on a missing or unreadable file | `{ ok: false, message: "Couldn't read a frame from this video." }`; the picker shows it and keeps Automatic |
| Gaming, no box, no cam found | `gameplay` + one warning (R3), job goes on |
| Gaming with a box, face model missing | the box is used; no face-model warning needed for that clip |
| Marked box too small (< 2% of the frame width or height) | the picker refuses to save it ("Draw a bigger box around the webcam.") |

## Acceptance criteria

- [x] Each placement gives `[cam, game]` crops inside the frame with even sizes and the right
      aspects; `none` gives `gameplay` (path tests).
- [x] A marked box is used instead of detection, also with no samples (path tests).
- [x] Gaming with a non-corner still face finds it (looser rule); with no face → `gameplay`
      (path tests).
- [x] A project without `facecam` gets exactly SPEC-080's result (regression test).
- [x] The clip override wins over the project; Follow face / Two people / Whole frame win over the
      placement (reframe stage test).
- [x] Changing the project's placement changes reframe's `settingsKey`.
- [x] `facecamPanels` and `captionAnchor` give the R6/R7 numbers for every placement.
- [x] Render builds the bottom, corner and gameplay filter strings, and real ffmpeg renders each
      at 1080×1920 (integration, skipped without ffmpeg).
- [x] Old project, edits and reframe files still parse; a box outside 0–1 is refused.
- [x] `media:frame` args builder (unit), and the handler refuses a missing file.
- [x] Box helper: drag and resize stay inside the image, normalize/denormalize round-trip (unit).
- [x] Gaming prompt line appears for bn, en, hi.
- [x] Typecheck passes; the New Project card and the inspector select are shadcn components.
- [ ] Manual (owner): a gaming project with each placement, and "Mark it myself" on a stream whose
      webcam isn't in a corner, look right in the app and in the exported files.

## Test plan

`reframe/path.test.ts`, `reframe/index.test.ts`, `shared/facecam.test.ts`,
`render/ffmpegArgs.test.ts` (+ the existing integration render file with `makeGamingVideo`),
`captions/ass.test.ts`, `shared/schemas.test.ts`, `media/frame.test.ts`,
`renderer/src/lib/box.test.ts`, `highlights/prompts` tests. The face detector is faked with
hand-made samples.

## Implementation notes

- No new dependency. The tile icons in the placement picker are drawn from `facecamPanels`
  itself, so the picture always matches the render.
- `media:frame` writes the JPEG to the OS temp folder and reads it back. `runTool` collects stdout
  as UTF-8 text, which would corrupt JPEG bytes from `pipe:1`. It runs in main (one frame is about
  100 ms of ffmpeg) with a 30 s timeout. The ffprobe step uses `probeMedia`, so a video with no
  audio track can't be marked (ingest refuses it anyway).
- `ClipEdits.layout` did not gain `gameplay`. "No face" is a face reaction choice
  (`facecamPlacement: "none"`), not a layout. The reframe file's `layout` did gain it.
- `planReframe(samples, source, forced?, gaming?)`: with `gaming` set, it skips SPEC-080's
  `fit-blur` rule (few faces), because a game stream with a hidden webcam should still show the
  gameplay crop rather than a blurred frame. "Whole frame" forced by the user still wins.
- The captions stage writes the anchor from `captionAnchor` (`position: { position, y | marginV }`
  in `writeAss`), replacing the old `"below-facecam"` string. The output for SPEC-080's layouts is
  byte-for-byte the same. The bubble's bottom-corner y uses each preset's caption safe bottom, and
  the captions use the largest of the project's presets (SPEC-090), so they never overlap.
- Cache: reframe `RULES_VERSION` 2 plus `facecam` in its `settingsKey`; render version 4. Clip
  edits already reach the per-clip hash.
- The review inspector uses a Select ("Project default" + 7) instead of the tile picker, because
  the column is narrow.
