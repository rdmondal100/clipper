# SPEC-080: Reframe to 9:16

| | |
|---|---|
| **Status** | Done |
| **Milestone** | M2 |
| **Depends on** | SPEC-070, SPEC-100, ADR-0002, ADR-0009 |
| **Code** | `src/main/media/faces.ts` (detector), `src/main/pipeline/reframe/` (tracks, layout, crop path), `src/main/pipeline/render/` (filters) |

## Goal

Keep the speaker in frame when a 16:9 video becomes 9:16, with smooth, camera-like movement. Use a
stacked layout for two-person shots and a blurred fit when there is no face to follow.

## Non-goals

- Who is speaking in a two-shot (mouth movement, diarization). `split` shows both people instead.
- Manual layout choice per clip: that's the review editor (SPEC-150), which will feed an override
  into this stage's settings.
- Zoom, or cuts between people inside one clip.

## Design

- **Detector (ADR-0009).** `createFaceDetector({ ffmpeg, modelPath })` in `src/main/media/faces.ts`
  returns `detectFaces({ video, start, end, fps, signal }) → FaceSample[]`, where
  `FaceSample = { t, faces: Array<{ x, y, w, h, score }> }`. `t` is seconds from `start`. Boxes are
  normalized to the video frame (0–1). ffmpeg decodes `video` from `start` to `end` with
  `fps=…,scale=640:640:force_original_aspect_ratio=decrease,pad=640:640:0:0`, as `bgr24` on a pipe.
  YuNet is decoded with score threshold 0.6 and NMS at IoU 0.3.
- **Pipeline wiring.** `PipelineDeps.detectFaces?` is optional. Without it (a test, or the model
  file missing), reframe writes `fill` with a centred static crop and logs one warning. The CLI,
  the worker and the eval build the detector from `resources/face/face_detection_yunet_2023mar.onnx`.
- **Stage.** `reframe` runs per clip, between snap and captions. It samples the 480p proxy (SPEC-030)
  at **4 fps** inside the clip and writes:
  - `stages/faces/<clipId>.json`: the raw samples plus the clip range and the model they came
    from. Reused when those match, so tuning the path never re-detects.
  - `stages/reframe/<clipId>.json`: `{ schemaVersion, layout, sourceWidth, sourceHeight, crops }`.
    Each crop is `{ width, height, y, keyframes: Array<{ t, x }> }`, where `x` is the crop's left
    edge in source pixels. `fill`: 1 crop; `split`: 2 crops (top, bottom); `fit-blur`: none.
- **Render** reads `reframe/<clipId>.json` and builds the filter (R9). With no reframe file (an M1
  project) it keeps the SPEC-100 centre crop.

## Layouts

| Layout | When | Output |
|---|---|---|
| `fill` | default | one 9:16 crop, full source height, following the subject |
| `split` | two tracks each in ≥ 60% of samples, too far apart for one 9:16 crop | two 9:8 crops stacked: left person on top |
| `fit-blur` | faces in < 30% of samples (slides, screen recordings, B-roll) | whole frame scaled to the output width over a blurred, zoomed copy |

A source that is already 9:16 or taller gets `fill` with a static crop of the whole width.

## Rules

- R1. **Tracks.** Faces are linked sample to sample, greedily by IoU ≥ 0.3 (or centre distance
  < half the face width). A track survives gaps of up to 1 s.
- R2. **Subject.** The track present in the most samples. On a tie, the one with the larger median
  face area.
- R2b. **Whoever is on screen.** In a sample where the subject isn't visible but another face is,
  the crop follows the largest visible face. (Edited podcasts cut between speakers; following only
  the subject would frame an empty chair.)
- R3. **Dead zone.** The crop does not move while the followed face's centre stays in the middle
  40% of the crop's width.
- R4. **Smooth pan.** The crop centre follows its target with critical damping (≈ 0.6 s), never
  faster than 60% of the crop width per second, and starts and stops without jumps.
- R4b. **Cut on a shot change.** When the followed face switches to another track and the new face
  is outside the dead zone, the crop cuts straight to it (a `cut` keyframe) instead of panning
  across the frame.
- R5. **Lost face.** If the subject is missing for > 2 s, the target glides to the subject's median
  position in the clip.
- R6. **Bounds.** Every crop lies inside the source frame. Width and height are even. `x` is
  rounded to whole pixels.
- R7. **Keyframes.** The path is simulated at 30 steps/s, then simplified: a point is dropped when
  linear interpolation between its neighbours stays within 2 px.
- R8. **Split.** Each crop is static (podcast guests barely move): width = half the source width,
  at most a full-height 9:8; height = width × 8/9. It's centred on its track's median x, with
  the face centre at 40% of the crop's height, clamped to the frame. The leftmost track goes on
  top.
- R9. **Render.**
  - `fill`: `crop` takes its `x` from a `sendcmd` file (`stages/reframe/<clipId>.cmd`, written by
    render), with one `crop x` command whenever the value changes, at 30 steps/s, piecewise-linear
    between keyframes and jumping at `cut` keyframes. Then scale, captions and the fps cap as in
    SPEC-100.
  - `split`: `split=2`, two `crop`s, each scaled to 1080×960, then `vstack`.
  - `fit-blur`: the background is the frame scaled to cover 1080×1920, cropped, `gblur=sigma=30`
    and darkened slightly; the foreground is scaled to width 1080 and overlaid centred.
- R10. **Cache.** `settingsKey` = `{ sampleFps, detector model file name, layout rules version }`.
  Stage `version` bumps whenever the tracking or path rules change.

## Gaming layout: facecam + gameplay (added 2026-11-29, owner request)

For game streams (GTA etc.) with a webcam overlay, the short shows the creator's facecam on top
and the gameplay below.

- R11. **Facecam detection.** A face track counts as a facecam when it is the only track in ≥ 30%
  of the samples and is in ≥ 50% of them, its median face is small (width < 0.12 of the frame), it
  sits in a corner (centre x < 0.3 or > 0.7, and y < 0.3 or > 0.62), and it is still (centre moves
  < 0.03 of the frame). The first draft (any edge, < 0.15, other faces allowed) took static
  two-person podcasts for game streams.
- R12. **Layout `facecam`.** Output = facecam panel 1080×640 on top + gameplay 1080×1280 below.
  The facecam crop is centred on the face, width = 3.4 × face width, with the panel's aspect
  (1080:640), clamped to the frame. The gameplay crop is the panel's aspect (1080:1280), full
  source height, centred horizontally, static. Crops: `[facecam, gameplay]`.
- R13. **When.** `auto` picks `facecam` whenever R11 finds one (before the split/fill choice). The
  review editor can force `facecam` (layout "Gaming"); without a detected facecam, forcing it
  falls back to `fill`.
- R14. **Captions** in `facecam` sit just under the facecam panel (top-aligned at y = 680), on the
  gameplay, away from game HUDs at the bottom.
- R15. **Gaming projects** (SPEC-085): the user's face reaction choice (top, bottom, a corner bubble
  or none, plus an optional marked webcam box) replaces R13's choice. Projects without it behave
  as above.

## Errors

| Case | Behaviour |
|---|---|
| Model file missing / onnxruntime fails to load | warn once, static centre `fill`, job goes on |
| ffmpeg fails on the proxy | stage fails with "Couldn't read the video to find faces. Run ingest again (--force ingest)." |
| No faces at all | `fit-blur` (R-table), not an error |

## Acceptance criteria

- [x] Crop path never leaves the frame and the pan speed limit holds (property test over random
      face paths, 200 runs); a jump happens only at a `cut` keyframe.
- [x] Dead zone: a face wobbling within the middle 40% leaves the crop still.
- [x] YuNet decoding + NMS gives one box per face on hand-built model outputs (unit) and on the real
      model with a public-domain portrait (integration, skipped without ffmpeg).
- [x] "Walking" fixture (portrait gliding across a 1920×1080 frame): the face centre is inside the
      crop in ≥ 95% of output frames (real detector, integration).
- [x] Two-person fixture → `split`; no-face fixture → `fit-blur` (real detector, integration).
- [x] Render: `fill` uses the sendcmd path, `split` and `fit-blur` build valid filter graphs that
      real ffmpeg renders at 1080×1920 (integration).
- [x] Without a detector, reframe writes a static centre `fill` and render matches SPEC-100's crop.

## Implementation notes

- **Detector (ADR-0009).** New dependency `onnxruntime-node` 1.31.1 (MIT) in `dependencies`: it
  runs YuNet in Node, so the CLI, the worker and the eval reframe the same way as the app. Its npm
  install script is blocked by npm's default policy and isn't needed on Windows; the prebuilt
  `bin/napi-v6/win32/x64` binaries load as they are. The model and its MIT licence are in
  `resources/face/`; `electron-builder.json` copies that folder. Shipping `node_modules/onnxruntime-node`
  is SPEC-170's job (the installer packs only `out/**` today).
- YuNet's ONNX input is **fixed at 640×640** (other sizes are rejected), so frames are letterboxed
  (`scale` to fit, `pad` right and bottom) and boxes are mapped back. About 5 ms per frame on the
  build PC's i5-13600K: a 60 s clip at 4 fps costs about 1.2 s.
- **Rules changed while building, after real results:**
  - R2b and R4b are new. With subject-only following, a cut between two speakers framed an empty
    background for seconds. Now the crop follows whoever is on screen and cuts on a shot change.
  - R4's speed limit went from 25% to **60%** of the crop width per second. At 25% (about 150 px/s
    on 1080p), someone crossing the frame in 6 s (about 330 px/s) walked out of the crop. Damping
    keeps the motion smooth.
  - R8's split crops are half the frame wide. A full-height 9:8 crop on 1920×1080 is 1215 px
    wide and showed both people in each half.
- **Captions in `split`** sit on the seam (ASS alignment 5). A rendered frame showed the bottom-safe
  captions over the lower person's face. The captions stage reads `reframe/<clipId>.json` (it runs
  after reframe) and its version went to 2. That's a small SPEC-090 change, made here because split
  needs it.
- `crop`'s `x` option is runtime-settable (the `T` flag) in the bundled ffmpeg 9.1, so `sendcmd` can
  move it. The command file holds only the frames where `x` changes.
- Render version went to 2 and checks that the reframe file matches probe's source size. A
  mismatch falls back to the centre crop with a warning.
- **Test videos** come from two public-domain NASA portraits (`fixtures/faces-src/`): a face walking
  across 1920×1080, a two-shot, and a slide with no face. They're built with ffmpeg during the test,
  so the true face position is known in every frame (`reframe/fixtureVideos.ts`). The walking test
  measures ≥ 95% of frames with the face inside the crop. I also checked frames of all three
  layouts by eye.
- Vitest's default timeout is now 30 s (`vitest.config.ts`). Real renders and face detection share
  the CPU with the rest of the suite and pushed slow tests past 5 s.
- Not done (non-goals): picking the active speaker in a two-shot, manual layout choice (SPEC-150),
  zoom.
