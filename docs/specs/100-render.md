# SPEC-100: Render and platform presets

| | |
|---|---|
| **Status** | Done (M1 part) |
| **Milestone** | M1 (center crop, one preset), M2 (reframe keyframes, all presets) |
| **Depends on** | SPEC-070, SPEC-090, SPEC-080 (M2), SPEC-170 |
| **Code** | `src/main/pipeline/render/` (`ffmpegArgs.ts`, `encoders.ts`, `presets.ts`), `resources/presets.json` |

## Goal

Produce upload-ready vertical MP4s for each selected platform, as fast as the hardware allows.

## Presets

Shipped as `resources/presets.json` (data, not code), parsed with `PresetSchema`:

```ts
{ id: "youtube-shorts" | "facebook-reels" | "instagram-reels" | "tiktok",
  label: string, width: 1080, height: 1920, maxFps: 30 | 60,
  minDurationSec: number, maxDurationSec: number,
  loudnessLUFS: -14, captionSafe: { top: number; bottom: number; side: number } }
```

Duration limits and safe zones change over time. **Check each platform's current rules before
every release** and update the JSON; never hard-code them in TypeScript.

## Outputs per clip and preset

- `exports/<clipId>_<presetId>.mp4` — H.264 High, AAC 48 kHz stereo, `+faststart`.
- `exports/<clipId>_<presetId>.jpg` — thumbnail from 0.5 s into the clip.
- `exports/<clipId>.meta.json` — title, hook, (M2) description and hashtags in the project language.

## Rules

- R1. **Encoder choice** at app start (cached): try `h264_nvenc`, `h264_qsv`, `h264_amf`, then the
  software encoder allowed by ADR-0006. "Listed in `ffmpeg -encoders`" isn't enough — each is
  verified by encoding one second of black video.
- R2. Seek accurately: `-ss <start> -to <end>` with re-encode, from the **source** (not the proxy).
- R3. M1 filter chain: center crop to 9:16 → scale to 1080×1920 → `subtitles=<ass>:fontsdir=<fonts>`
  → fps = min(source fps, preset maxFps). M2 replaces the crop with SPEC-080 keyframes/layouts.
- R4. Audio: single-pass `loudnorm` to the preset's LUFS target.
- R5. One render at a time (they already saturate CPU/GPU); progress from `-progress pipe:1`.
- R6. File names are ASCII (`c03_youtube-shorts.mp4`); the human title lives in `meta.json`.
- R7. Pass the job `signal`; cancel deletes the partial file.

## Language notes

Captions come from SPEC-090; the fonts folder from SPEC-170 must be passed as `fontsdir`.
`meta.json` text is in the project language (UTF-8, NFC).

## Acceptance criteria

- [x] Output is 1080×1920, duration within ±0.1 s of the clip, has an audio stream (ffprobe check).
- [x] `moov` atom precedes `mdat` (faststart) — checked by reading the file header.
- [x] Encoder fallback: when the first two encoders fail the test encode, the third is used.
- [x] Generated ffmpeg args snapshot-tested for one clip per language (catches accidental changes).
- [x] Integrated loudness of output within ±2 LU of target on one fixture (skipped without ffmpeg).
- [x] Cancel removes the partial MP4.

## Implementation notes (M1)

- Code: `render/encoders.ts` (R1), `render/ffmpegArgs.ts` (R2–R4), `render/presets.ts`
  (`readPresets`, `selectPresets`, `renderKey`), `render/index.ts` (per-clip stage,
  `createRenderStage({ bins, fontsDir, presets, chooseEncoder? })`). `ExportMetaSchema` is in
  `shared/schemas.ts`. The CLI loads presets with `readPresets`.
- Encoders, in order: `h264_nvenc`, `h264_qsv`, `h264_amf`, `libx264`, `libopenh264` (ADR-0006:
  libx264 exists only in the GPL dev build; the shipped LGPL build falls back to OpenH264 with
  `-rc_mode quality -b:v 12M -maxrate 16M`, measured in SPEC-170 M5). Each is tested by encoding 1 s of 1080×1920 black with its real settings. The
  result is cached per ffmpeg path for the process lifetime; a cancelled check isn't cached. On the
  build PC (Intel), NVENC and AMF fail and QSV is picked. QSV needs `-pix_fmt nv12`; the others use
  `yuv420p`. Quality: x264 CRF 20 / NVENC CQ 21 / QSV global_quality 21 / AMF QP 20/22, to be
  tuned in SPEC-180.
- R2: `-ss <start> -to <end>` are input options before `-i`. With a re-encode this is frame
  accurate and output timestamps start at 0, which is the time base the `.ass` file uses.
- Filter paths: `subtitles=filename=…:fontsdir=…` use ffmpeg's two-level escaping
  (`filterPath`): backslashes become `/`, then `:` and `'` are escaped for the option, then
  `\ ' [ ] , ;` for the filtergraph. The integration test renders from a folder named
  `it's a test, ভিডিও` to prove it.
- Frame rate: `fps=<maxFps>` is added only when the source is faster than the preset's cap;
  otherwise the source rate is kept (that is what min(source, max) means).
- Audio: `loudnorm=I=<LUFS>:TP=-1.5:LRA=11`, AAC 192k, 48 kHz stereo (loudnorm resamples to
  192 kHz internally, so `-ar 48000` is required).
- Open question answered for M1: one file per selected preset, but presets with the same
  `renderKey` (size, effective fps cap, LUFS) are encoded once and copied. The shipped presets all
  differ only in safe zones and duration limits, so a 30 fps source encodes once for all four.
- Captions use the largest safe zone of the project's presets (SPEC-090), so the copy is valid.
- Thumbnail: a second small ffmpeg call on the finished MP4 (`-ss 0.5`, one frame, `-q:v 3`).
- R7: every ffmpeg output is written to `<file>.tmp` and renamed when complete. The `.tmp` is
  removed on failure, disk full and cancel. `exports/` is created before ffmpeg runs.
- R5: the runner runs units one at a time, so renders never overlap.
- Loudness acceptance: there are no `fixtures/*/short.mp4` yet, so it was measured (ebur128) on a
  synthetic 8 s testsrc2 + 440 Hz sine source. Rerun on a real fixture when they exist.
- The duration limits in presets (`minDurationSec`/`maxDurationSec`) are not enforced here. Snap
  enforces the project's `minSec`/`maxSec`; a cross-check belongs with the SPEC-140 settings UI.

## Open questions

- Do we export one file per platform, or one file plus per-platform metadata? (Start: one file per
  selected preset; most presets are identical, so dedupe identical settings and copy.)

- **A/V sync (2026-11-29):** stream recordings (OBS, Twitch VODs) drop audio packets. The AAC encoder then packed the remaining samples together, and audio after a gap played early (0.49 s for a 0.5 s gap in `render/sync.test.ts`). Render and the ingest proxy now run `aresample=async=1:first_pts=0` before anything else, which fills gaps with silence by timestamp. The test also covers late-starting audio and dropped video frames. Ingest is now version 2 and render version 3, so existing projects re-render.
