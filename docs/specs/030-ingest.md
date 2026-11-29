# SPEC-030: Ingest

| | |
|---|---|
| **Status** | Done, except the fixture run (needs `fixtures/*/short.mp4`, see Implementation notes) |
| **Milestone** | M1 |
| **Depends on** | SPEC-010, SPEC-020, SPEC-170 (binaries) |
| **Code** | `src/main/pipeline/ingest/` (`index.ts`, `args.ts`, `loudness.ts` + tests), `src/main/media/` (`process.ts`, `ffmpeg.ts`, `ffprobe.ts` + tests) |

## Goal

Read the source video once and produce everything later stages need: metadata, a 16 kHz mono WAV
for transcription, a light proxy for the UI, and a loudness curve for scoring and silence detection.

## Non-goals

URL download (SPEC-190). Choosing between several audio tracks (first default track only in v1).

## Outputs

- `media/probe.json` (`ProbeSchema`): duration, container, size, video `{ streamIndex, width,
  height, fps, codec, rotation }`, audio `{ streamIndex, codec, sampleRate, channels }`.
  `streamIndex` is the source stream ingest used, so render (SPEC-100) maps the same track.
- `media/audio_16k.wav`: PCM s16le, 16 kHz, mono.
- `media/proxy_480p.mp4`: H.264, 480 px tall (even width, aspect kept, rotation applied),
  constant frame rate, a keyframe every second (smooth scrubbing), AAC audio, `+faststart`.
- `media/loudness.json`: RMS level in dBFS for every 0.5 s window, computed in Node from the WAV.
  Exactly `ceil(durationSec / 0.5)` values: window `i` covers `[i × 0.5, (i + 1) × 0.5)` s.

## Rules

- R1. Probe first with ffprobe (JSON output). Reject with a clear message if there is no audio
  stream ("This video has no sound, so there is nothing to transcribe").
- R2. Reject videos shorter than 60 s. Warn (don't block) above 6 hours.
- R3. Decode once: a single ffmpeg run writes both the WAV and the proxy.
- R4. Progress comes from ffmpeg `-progress pipe:1` (`out_time_us` ÷ duration).
- R5. Phone videos: apply rotation metadata; store displayed width/height in `probe.json`.
- R6. Variable frame rate sources are converted to constant frame rate in the proxy. All timing in
  the app uses seconds, never frame numbers.
- R7. Loudness is computed by streaming the WAV (no full read into memory for multi-hour files).
- R8. Pass the job `signal` to ffmpeg so cancel kills it.

## Language notes

Source paths may contain Bangla/Hindi characters (test it). Output paths are ASCII (SPEC-010).

## Errors

| Case | User sees |
|---|---|
| ffprobe fails / unsupported file | "Can't read this video. Try converting it to MP4." |
| No audio | see R1 |
| Shorter than 60 s (R2) | "This video is shorter than 1 minute. Clipper needs at least 60 seconds to find clips in." |
| Longer than 6 h (R2) | Warning only: "This video is longer than 6 hours. Processing will take a long time." |
| Low free space before decoding (SPEC-010 R9) | Warning only: "Low disk space: this video needs about X GB free on the projects drive (Y GB free now)." |
| Disk full during write | "Not enough disk space: this video needs about X GB free on the projects drive (Y GB free now)." |

## Acceptance criteria

- [ ] All fixtures (bn, en, hi) produce the four outputs, each valid by schema. *(Test written; it
      skips until `fixtures/{bn,en,hi}/short.mp4` exist. Generated media passes the same checks.)*
- [x] WAV is 16 kHz mono s16le (checked with ffprobe in the test).
- [x] Proxy is 480 px tall, has audio, keyframe interval ≤ 1 s.
- [x] `loudness.json` has `ceil(duration / 0.5)` values (±1).
- [x] A rotated phone-video fixture reports displayed dimensions.
- [x] Source path with Bangla and Hindi characters works.
- [x] Cancel during ingest kills ffmpeg within 2 s and leaves no outputs recorded.

## Test plan

- Unit: ffprobe JSON parsing with recorded outputs; loudness on a generated sine/silence WAV.
- Integration (skipped when binaries are missing): runs on `fixtures/*/short.mp4` (60–90 s).

## Open questions

- Proxy at 480p or 540p? (Start 480p; revisit if the review player looks too soft.)

## Implementation notes

API (no Electron):

- `createIngestStage({ bins: { ffmpeg, ffprobe }, statfs? })` → `Stage` (`version: 1`,
  `readsSource: true`, `settingsKey: () => null`: the source fingerprint is ingest's whole input).
  Registered in `createPipeline`, so every CLI run now needs ffmpeg and ffprobe.
- `src/main/media/`: `runTool(bin, args, { signal, onStdoutLine, stderrLimit })` (spawn with cancel),
  `runFfmpeg(bin, args, { signal, durationSec, onProgress })` → `{ ok } | { ok: false, exitCode,
  diskFull, stderr }`, `probeMedia(bin, path, { signal })` / `parseProbe(json)` (ffprobe JSON is
  parsed with `FfprobeOutputSchema`, then mapped to probe.json fields).
- `ingest/args.ts` builds the one ffmpeg command (snapshot-tested); `ingest/loudness.ts` holds
  `computeLoudness` (streamed) and `fitLength`.

Exact ffmpeg command (after `-hide_banner -nostdin -v error -nostats -progress pipe:1 -y`):

```
-i <source>
-map 0:<audio> -af aresample=async=1:first_pts=0 -ac 1 -ar 16000 -c:a pcm_s16le -f wav media/audio_16k.wav.tmp
-map 0:<video> -map 0:<audio> -vf fps=<rate>,scale=-2:480 -pix_fmt yuv420p
  -c:v libx264 -preset veryfast -crf 28 -g <floor(rate)> -c:a aac -b:a 96k [-ac 2]
  -movflags +faststart -f mp4 media/proxy_480p.mp4.tmp
```

Decisions and gotchas:

- **Atomic media:** ffmpeg writes `<file>.tmp` (hence the explicit `-f wav` / `-f mp4`; `+faststart`
  works on any name), and ingest renames both only after ffmpeg exits 0 (`replaceFile`, with
  SPEC-010's Windows rename retry). Cancel leaves only `.tmp` files, which the runner deletes.
  `probe.json` and `loudness.json` are written last, so a failed ingest leaves no new final files.
- **Cancel:** `runTool` rejects only after the child's `close` event. On Windows a killed ffmpeg
  still holds its files until it has exited, and the runner's `.tmp` cleanup would fail with
  `EBUSY` otherwise. Measured: abort to settled run in under 100 ms.
- **Audio alignment:** `aresample=async=1:first_pts=0` pads silence when the audio track starts
  after the video, so WAV time 0 is video time 0 for transcription, loudness and render.
- **Proxy frame rate (R6):** `fps` filter at the source's average rate (ffprobe's rational, e.g.
  `30000/1001`), capped at 30. GOP = `floor(rate)` frames, so keyframes come every ≤ 1 s
  (29 frames = 0.968 s at 29.97 fps; 30 would be 1.001 s).
- **Proxy encoder:** `libx264` (`-preset veryfast -crf 28`) when the build has it, else
  `libopenh264` (`-rc_mode quality -b:v 1500k -maxrate 2M`), picked once per ffmpeg by a 1 s test
  encode (`chooseProxyEncoder` in `render/encoders.ts`). Only software encoders: the proxy is small
  and this avoids GPU driver surprises. No `version` bump: dev-build args are unchanged, and a
  libx264 proxy stays valid in the shipped app. No H.264 encoder at all stops ingest with
  "This copy of ffmpeg can't encode H.264 video ... Reinstall Clipper."
- **Rotation (R5):** `rotation` is the display-matrix angle as ffprobe reports it (counter-clockwise),
  normalized to 0–359; a phone portrait video reports `-90`, stored as `270`. Old files with only a
  clockwise `rotate` tag are negated to the same convention. Width and height are swapped for 90/270.
  ffmpeg's default autorotate turns the proxy upright before `-vf`. Pixel aspect ratio is not applied
  to `width`/`height` (anamorphic sources are rare); the proxy keeps the source's SAR.
- **Stream choice:** the default video/audio stream, else the first. Cover art (`attached_pic`) is
  not video, so an audio-only file (music with a cover) is "Can't read this video". `fps` is the
  average frame rate, falling back to `r_frame_rate`.
- **Loudness:** RMS per window against 32768, `20·log10`, rounded to 0.01 dB; digital silence is
  `-100` (JSON has no `-Infinity`). The array is padded with `-100` or trimmed to exactly
  `ceil(durationSec / 0.5)`, because the container duration can differ from the audio's by a few
  frames. The WAV header is read by walking RIFF chunks (ffmpeg writes a `LIST` chunk first); a
  data size larger than the file (a writer that couldn't seek back) is read to the end of the file. Samples split across read chunks are carried.
- **Disk space:** after probing, ingest runs SPEC-010's `checkFreeSpace` and only warns (the CLI can
  be Ctrl+C'd; the app's prompt belongs to SPEC-140). A `statfs` failure skips the check. Disk full is
  recognized from ffmpeg's stderr ("No space left on device", "not enough space on the disk") or an
  `ENOSPC` from our own writes; partial `.tmp` files are deleted before free space is measured for
  the message.
- **Errors:** the user-facing messages are `MESSAGES` in `ingest/index.ts`. ffprobe's detail goes to
  debug only; ffmpeg's last three stderr lines go to a warning (the job log redacts paths).
- **No new dependency:** `node:child_process` `spawn` instead of execa (the old `media/index.ts`
  comment suggested it). `spawn` takes an `AbortSignal` and we stream stdout line by line ourselves;
  execa would add nothing else we use.

Tests:

- Unit: `media/ffprobe.test.ts` uses real ffprobe 9.1 output recorded in
  `fixtures/recorded/ffprobe/{landscape,portrait}.json` (file name replaced); `media/process.test.ts`
  uses `node` as the child process; `ingest/loudness.test.ts` writes its own WAVs (sine, silence,
  `LIST` chunk, 7-byte reads).
- Integration (`ingest/index.test.ts`, skipped without ffmpeg/ffprobe in `resources/bin/win-x64` or
  `CLIPPER_BIN_DIR`): generates its media with lavfi (`testsrc2` + 440 Hz `sine`, 320×240 at
  29.97 fps, 61 s), a variable-frame-rate source, a phone-style copy with `-display_rotation -90`,
  a copy under a Bangla/Hindi path with composition-exclusion letters, a silent, a 10 s and a
  non-video file. About 9 s in total.
- **Fixture box still open:** `fixtures/{bn,en,hi}/short.mp4` aren't in the repo (videos are
  git-ignored and none were added yet). The "fixture bn/en/hi" tests run automatically once they
  exist; tick the first box after they pass.
