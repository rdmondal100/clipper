# SPEC-170: Binaries, fonts and packaging

| | |
|---|---|
| **Status** | Done (M0 and M5 parts), except the clean-PC install check (manual, owner) and auto-update (deferred: no release host yet) |
| **Milestone** | M0 (`check:bins`), M5 (installer) |
| **Depends on** | ADR-0006 |
| **Code** | `scripts/check-bins.ts` (entry), `scripts/bins/` (`check.ts`, `binDir.ts` + tests), `scripts/fetch-binaries.ts` + `scripts/bins/fetch.ts` (M5), `electron-builder.json`, `resources/` |

## Goal

The app and CLI always know where ffmpeg, ffprobe, whisper-cli, yt-dlp, fonts and models are, and
can tell the developer or user exactly what's missing.

## Layout

```
resources/
  bin/win-x64/   ffmpeg.exe ffprobe.exe whisper-cli.exe (+ its DLLs) yt-dlp.exe   (git-ignored)
  fonts/         HindSiliguri-Bold.ttf Hind-Bold.ttf Montserrat-ExtraBold.ttf + OFL.txt
  presets.json   SPEC-100
  licenses/      third-party licence texts (M5)
  icon.png
models/ (outside resources, in userData in production; resources/models in dev, git-ignored)
```

## M0: `npm run check:bins`

- R1. Checks each binary exists and runs (`-version` / `--version`), prints its version.
- R2. Checks ffmpeg has the `subtitles` filter (libass) and lists which H.264 encoders it reports.
- R3. Checks the three caption fonts exist.
- R4. Exits 0 if everything is present, 2 otherwise, with where to get each missing item:
  - FFmpeg: a Windows build that includes libass (e.g. the "full" builds from gyan.dev or BtbN);
    for distribution see ADR-0006.
  - whisper.cpp: Windows release from the official whisper.cpp GitHub repository (CPU, CUDA or
    Vulkan build); copy `whisper-cli.exe` and its DLLs.
  - yt-dlp: `yt-dlp.exe` from its GitHub releases.
  - Fonts: Google Fonts (Hind Siliguri, Hind, Montserrat), static TTFs, SIL OFL.
- R5. Record the exact versions and download URLs you used in this spec's implementation notes.

## M5: packaging

- R6. `npm run fetch:bins` downloads the pinned shipping binaries (ffmpeg LGPL, whisper-cli,
  yt-dlp), checks each SHA-256 before using it (a cached download is reused only while its hash
  matches) and writes them to `resources/bin/dist-win-x64`. A wrong hash stops the run before
  anything is copied. `dist:win` runs it first; `dist:dir` builds an unpacked app for checks.
- R7. **whisper-cli gets a UTF-8 code page** (found in SPEC-040, R11): the 1.9.5 Windows build reads
  its arguments in the ANSI code page, so Bangla/Hindi paths and the bn/hi `--prompt` arrive as `?`.
  Its embedded manifest only has the UAC part, so a side-by-side `.manifest` file is ignored.
  `fetch:bins` replaces the embedded manifest with one that keeps `asInvoker` and adds
  `<activeCodePage xmlns="http://schemas.microsoft.com/SMI/2019/WindowsSettings">UTF-8</activeCodePage>`
  (Windows 10 1903+), using the Windows SDK's `mt.exe`:
  `mt.exe -nologo -manifest utf8.manifest "-outputresource:whisper-cli.exe;#1"`. No mt.exe = the run
  fails with a hint. The dev copy in `win-x64` stays unpatched, so the transcribe stage still skips
  non-ASCII prompts there with a warning.
- R8. `extraResources`: `resources/bin/dist-win-x64 → bin`, `fonts`, `face`, `presets.json`,
  `caption-styles.json`, `licenses`. `utils/paths.ts` resolves them under `process.resourcesPath`
  when packaged. `asarUnpack` for `onnxruntime-node` (native, SPEC-080). SQLite is `node:sqlite`
  (ADR-0008), so nothing else is native.
- R9. NSIS installer, `oneClick: false` (choose install folder), per-user, keeps app data and
  projects on uninstall. Its licence page shows `THIRD-PARTY-NOTICES.txt`.
- R10. `resources/licenses/` holds the licence text of every bundled third-party component plus
  `ffmpeg-SOURCE.txt` (download, hash, configure line), as ADR-0006 requires.
- R11. Software H.264 in the shipped build is OpenH264 (ADR-0006), for both render and the ingest
  proxy, with the settings measured below (SPEC-100, SPEC-030).
- Whisper models are downloaded in onboarding (SPEC-155), not bundled.
- **Later (not in this spec):** auto-update with electron-updater, and `yt-dlp -U` on demand. Both
  need a release host, which doesn't exist yet (the repo isn't published). Picking one is a future
  ADR; adding the dependency now would only ship dead code.

## Acceptance criteria

M0:

- [x] With nothing in `resources/bin`, `npm run check:bins` exits 2 and lists all four binaries
      with download hints.
- [x] With everything present it exits 0 and prints versions, libass status and encoders.

M5:

- [x] `fetch:bins` refuses a download whose SHA-256 doesn't match and copies nothing
      (`scripts/bins/fetch.test.ts`); a cached download with the right hash isn't fetched again.
- [x] `CLIPPER_BIN_DIR=resources/bin/dist-win-x64 npm run check:bins` exits 0 with libass and
      `libopenh264` listed, and no libx264.
- [x] The patched whisper-cli receives a Bangla argument intact (`ভিডিও.wav`; the unpatched copy
      gets `?????.wav`).
- [x] With no GPU encoder and no libx264, render and the ingest proxy use OpenH264
      (`encoders.test.ts`, `ingest/args.test.ts`).
- [x] The installer builds (`Clipper-Setup-<version>.exe`); the unpacked app has `bin`, `fonts`,
      `face`, `licenses`, the presets and the unpacked onnxruntime, and starts.
- [x] Licence texts for every bundled third-party component are in the installer.
- [ ] A clean Windows 10/11 PC installs the app and renders a clip with no manual steps. **Manual,
      for the owner** (no VM on the build PC); the packaged app was only started on the build PC.

## Implementation notes (M0)

**Code.** `scripts/bins/check.ts` holds the checks as pure functions (`checkBins(deps)` →
report, `formatReport(report)` → lines), with the disk and `spawnSync` injected, so
`check.test.ts` covers every rule with fakes. `scripts/check-bins.ts` is the thin entry, run with
`tsx` like `npm run clip`. It replaces `check-bins.mjs`. No new dependencies.

**Behaviour worth knowing:**

- A binary only counts as working if it exits 0 **and** prints a version line. whisper-cli exits 0
  even on an unknown flag (`error: unknown argument: -v`), so the exit code alone proves nothing.
  Version flags: `ffmpeg/ffprobe -hide_banner -version`, `whisper-cli --version`
  (`whisper.cpp version: 1.9.5`), `yt-dlp --version`.
- When a DLL is missing, Windows exits with `0xC0000135` and prints nothing. The check names that
  case ("a DLL is missing next to it"); the old script reported it as working.
- Encoders are parsed from `ffmpeg -encoders` (second word of each flag line) and filtered to the
  SPEC-100 R1 list, in its order: `h264_nvenc, h264_qsv, h264_amf, libx264, libopenh264`.
  `libx264rgb` and `h264_mf` are listed by ffmpeg but are not candidates. Being listed does not
  mean the encoder works on this PC; SPEC-100 R1 test-encodes.
- Caption font names come from `captionFont.file` in `src/shared/languages.ts` (imported, not
  regex-scraped), so a font change in the registry is checked automatically.
- `CLIPPER_BIN_DIR` is resolved by `scripts/bins/binDir.ts`, shared with `npm run clip`: it is read
  from `.env.local` too, and a relative path is relative to where you typed the command
  (`INIT_CWD`). Before this, check:bins ignored `.env.local` and resolved against `apps/electron`.
- Missing ffmpeg skips the libass and encoder checks (they would only repeat the failure).

**R5: what is in `resources/bin/win-x64` for development** (git-ignored; SHA-256 checked against
the digest GitHub publishes for each asset):

| Tool | Version | Download | SHA-256 |
|---|---|---|---|
| ffmpeg + ffprobe | 9.1 `full_build` (gyan.dev; GPL, includes libass, libx264, NVENC, QSV, AMF) | `https://github.com/GyanD/codexffmpeg/releases/download/9.1/ffmpeg-9.1-full_build.7z` | `1a86f2c8b51b4990ae9a0b0f8bd4f345f5c79389d293ac3fda128a58ec507b16` |
| whisper-cli | 1.9.5, CPU build (release `b5454`, same commit as tag `v1.9.5`: `d1be6fd`) | `https://github.com/ggml-org/whisper.cpp/releases/download/b5454/whisper-bin-x64.zip` | `6ba69e3482d7826214f90a6a9c84ca07782aec1e1d0c6a7c30c994fd5d816ccb` |
| yt-dlp | 2026.11.23 | `https://github.com/yt-dlp/yt-dlp/releases/download/2026.11.23/yt-dlp.exe` | `622ed48023cac1daa52a3bf3a6ac38f03514de214b5f0fa069389fd0f6d17e5c` |

- The whisper.cpp Windows zips are attached to the `bNNNN` build releases, not to the `vX.Y.Z`
  tags (`v1.9.6` had no assets). Pick the `bNNNN` with the same commit as the tag.
- From the whisper zip, copy `whisper-cli.exe`, `whisper.dll`, `ggml.dll`, `ggml-base.dll` and all
  `ggml-cpu-*.dll`. The CPU backends are loaded at runtime by CPU type, so they don't show in the
  import table. `llama.dll`, `parakeet.dll` and `SDL2.dll` belong to the zip's other tools and are
  not needed. GPU builds (`whisper-bin-win-cuda-*`) are a SPEC-155 hardware-profile choice.
- The `.7z` is 75 MB, against 264 MB for the `.zip`. Windows 11's own `C:\Windows\System32\tar.exe`
  (bsdtar) extracts it, so no 7-Zip is needed. Git Bash's GNU `tar` can't.
- This ffmpeg is GPL (libx264). Fine for M0–M4; the shipping build is ADR-0006's decision.

**Fonts** (`resources/fonts/`, committed; SIL OFL 1.1 allows redistribution):

| File | Source (pinned commit) |
|---|---|
| `HindSiliguri-Bold.ttf` | `google/fonts` `ofl/hindsiliguri/` @ `335918c` |
| `Hind-Bold.ttf` | `google/fonts` `ofl/hind/` @ `ae83d01` |
| `Montserrat-ExtraBold.ttf` | `JulietaUla/Montserrat` `fonts/ttf/` @ `679ead9` (google/fonts only has the variable font) |

`OFL.txt` contains the three families' licence files concatenated verbatim, one section per font.
They have different copyright lines, so none of the text was merged.

## Implementation notes (M5)

**Code.** `scripts/bins/fetch.ts` holds the pins and the orchestration with network, disk and spawn
injected (`fetch.test.ts` covers hash checks, caching and the mt.exe step); `scripts/fetch-binaries.ts`
is the thin entry, run with `tsx` like `check:bins` (TypeScript instead of the planned `.mjs`, for
the same tests and style). Downloads are cached in `resources/bin/.cache` (git-ignored, like the
output). No new dependencies: Node's `fetch` and `crypto`, Windows' `tar.exe` for zips, and the
SDK's `mt.exe` (newest `Windows Kits\10\bin\<version>\x64\mt.exe`).

**Shipped binaries** (`resources/bin/dist-win-x64`):

| Tool | Version | Download | SHA-256 |
|---|---|---|---|
| ffmpeg + ffprobe | n9.1-7-gb19b76de55, BtbN `win64-lgpl-9.1` (static, `--enable-version3` → LGPL v3; libass, libopenh264, NVENC, QSV, AMF; no libx264) | `https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/download/autobuild-2026-11-29-12-41/ffmpeg-n9.1-7-gb19b76de55-win64-lgpl-9.1.zip` | `91bfd1ef9040ec7b7b867e546168f17014f5afc58b8633150dbea3df314a8a90` |
| whisper-cli | 1.9.5 CPU (same zip as dev) | see the M0 table | zip as M0; patched exe `db750391f5f45fbdd427293cd4d9573d1942f549aff1642502ac5904e79743c8` |
| yt-dlp | 2026.11.23 (same as dev) | see the M0 table | see the M0 table |

- BtbN deletes old `autobuild-*` releases after a while. When the pinned URL returns 404, pick the
  newest `ffmpeg-n9.1-*-win64-lgpl-9.1.zip`, take the `digest` the GitHub API shows for it, update
  `PINS` and `licenses/ffmpeg-SOURCE.txt`, and re-run `check:bins` on it.
- The patched whisper-cli hash comes from mt.exe and may differ with another SDK version. That's
  fine: the zip's hash is what gets verified.
- `ffmpeg-SOURCE.txt` has the build's configure line; the libraries built into the static ffmpeg
  keep their own licences and are named there. onnxruntime-node ships no licence file, so
  `onnxruntime-MIT.txt` is the MIT text with Microsoft's copyright line (its package.json says MIT).

**OpenH264 vs libx264** (ADR-0006 consequence). 10 s of 1080×1920 at 30 fps, VMAF against a
near-lossless reference (ffmpeg `libvmaf`). The source is a Mandelbrot zoom with light grain:
detailed motion, close to a worst case. The `fixtures/*` videos are still images over speech, so
both encoders score the same on them (97.4 VMAF at ~25 KB), which tells us nothing.

| Encoder | Settings | Size (10 s) | VMAF |
|---|---|---|---|
| libx264 | `-preset medium -crf 20` | 23.6 MB | 93.9 |
| libopenh264 | `-rc_mode quality -b:v 8M -maxrate 8M` | 10.0 MB | 74.6 |
| libopenh264 | `-rc_mode quality -b:v 12M -maxrate 12M` | 15.0 MB | 82.5 |
| libopenh264 | `-rc_mode quality -b:v 16M -maxrate 16M` | 20.0 MB | 87.7 |
| libopenh264 | `-rc_mode quality -b:v 20M -maxrate 20M` | 25.0 MB | 91.1 |

Chosen: `-rc_mode quality -b:v 12M -maxrate 16M`. Talking-head footage needs far fewer bits than
this test, and quality mode spends less than the target on easy video. Platforms re-encode uploads,
and 12 Mbit/s is above YouTube's recommended 1080p upload rate. On detailed motion, OpenH264 at the
same size is ~3 VMAF points below x264; PCs with a working GPU encoder (tried first) are not
affected. Revisit with real footage in SPEC-180 if software-only output looks soft.
`-profile:v high` is accepted by this libopenh264.

**Smoke check on the build PC:** `release/win-unpacked/Clipper.exe` ran for 12 s with no errors
before being killed; the NSIS installer (`Clipper-Setup-0.1.0.exe`, 319 MB, mostly Electron,
onnxruntime with DirectML, and ffmpeg) builds with `--prepackaged`. It isn't signed (no certificate).
