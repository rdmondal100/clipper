# ADR-0006: FFmpeg build and licence

Status: Accepted (2026-11-29, decided by the agent under the owner's hand-over, see roadmap)
Date: 2026-11-25

## Context

FFmpeg builds that include libx264 are GPL. Shipping a GPL build inside a closed-source paid app
is a licence problem. Hardware encoders (NVENC, QuickSync, AMF) are available in LGPL builds, but
machines without a supported GPU still need a software H.264 encoder.

## Options

1. Open-source the app under a GPL-compatible licence and ship a GPL build (simplest technically).
2. Ship an LGPL build: hardware encoders + a non-GPL software fallback (e.g. OpenH264), accept
   lower software-encode quality.
3. Don't bundle FFmpeg; download it on first run as a separate component the user installs.

## Decision

**Option 2: ship an LGPL FFmpeg build.** It has the hardware encoders (NVENC, QuickSync, AMF), libass
for captions, and **OpenH264** (BSD) as the software H.264 fallback.

- It's safe whatever the app's licence becomes: FFmpeg runs as a separate process and stays LGPL.
  The installer ships its licence text and the exact source reference (build tag + configure line).
  Nothing in Clipper links FFmpeg.
- It's reversible: if the owner open-sources Clipper under a GPL-compatible licence, option 1 is a
  one-file change (`fetch-binaries.mjs` pins a GPL build instead).
- Option 3 (download on first run) was rejected: one more step that can fail on a fresh PC, for no
  licence gain over option 2.
- Development builds (gyan.dev GPL `full_build`) stay fine for M0–M4. Only shipped binaries follow
  this ADR.

## Consequences

- SPEC-100's encoder order becomes `h264_nvenc, h264_qsv, h264_amf, libopenh264` for shipped
  builds. `libx264` is used only when present (dev builds).
- OpenH264 has fewer quality controls than x264. SPEC-170 M5 must render the same clip with both
  and record size and quality, and set OpenH264's bitrate (it has no CRF) so software-only PCs
  still produce good shorts.
- SPEC-170 M5 picks and pins a Windows LGPL build (e.g. BtbN `win64-lgpl` with libass and
  libopenh264). It checks with `check:bins` that `subtitles` and `libopenh264` are present, and
  records the build, SHA-256 and configure flags.
