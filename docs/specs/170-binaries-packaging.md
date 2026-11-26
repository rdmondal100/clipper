# SPEC-170: Binaries, fonts and packaging

| | |
|---|---|
| **Status** | Done (M0 part); M5 part Draft |
| **Milestone** | M0 (`check:bins`), M5 (installer) |
| **Depends on** | ADR-0006 |
| **Code** | `scripts/check-bins.ts` (entry), `scripts/bins/` (`check.ts`, `binDir.ts` + tests), `scripts/fetch-binaries.mjs` (M5), `electron-builder.json`, `resources/` |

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

## M5: packaging (draft)

- `extraResources`: `resources/bin/win-x64 → bin`, `resources/fonts → fonts`, `presets.json`,
  `licenses`. `utils/paths.ts` resolves them under `process.resourcesPath` when packaged, like
  WorkPulse's `siteReaderPath()`.
- `asarUnpack` for `better-sqlite3` (native, SPEC-120).
- NSIS installer, `oneClick: false` (choose install folder), don't delete projects on uninstall.
- `fetch-binaries.mjs` downloads pinned versions and verifies SHA-256 before `dist:win`.
- Auto-update with electron-updater; yt-dlp updated separately (`yt-dlp -U` on demand).
- Whisper models are downloaded in onboarding (SPEC-155), not bundled.
- **whisper-cli must get a UTF-8 code page** (found in SPEC-040, R11): the 1.9.5 Windows build reads
  its arguments in the ANSI code page, so Bangla/Hindi paths and the bn/hi `--prompt` arrive as `?`.
  Its embedded manifest only has the UAC part, so a side-by-side `.manifest` file is ignored.
  Replacing the embedded manifest with one that adds
  `<activeCodePage xmlns="http://schemas.microsoft.com/SMI/2019/WindowsSettings">UTF-8</activeCodePage>`
  fixes both (Windows 10 1903+), tested on a copy:
  `mt.exe -nologo -manifest utf8.manifest "-outputresource:whisper-cli.exe;#1"` (Windows SDK). Do it in
  `fetch-binaries.mjs` after the SHA-256 check (or build whisper.cpp with the manifest), and record
  the new hash. Until then the transcribe stage skips non-ASCII prompts with a warning.

## Acceptance criteria

M0:

- [x] With nothing in `resources/bin`, `npm run check:bins` exits 2 and lists all four binaries
      with download hints.
- [x] With everything present it exits 0 and prints versions, libass status and encoders.

M5 (to finalize):

- [ ] A clean Windows 10/11 VM installs the app and renders a clip with no manual steps.
- [ ] Licence texts for every bundled third-party component are in the installer.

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
