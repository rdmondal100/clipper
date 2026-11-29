# resources/bin/win-x64/

Put these here for development (they are git-ignored):

- `ffmpeg.exe`, `ffprobe.exe`: a build that includes libass
- `whisper-cli.exe` plus `whisper.dll`, `ggml.dll`, `ggml-base.dll` and every `ggml-cpu-*.dll`,
  from the whisper.cpp Windows release (the `bNNNN` release that matches the version tag)
- `yt-dlp.exe`: only needed for URL import (SPEC-190)

Then run `npm run check:bins`. The exact versions, URLs and SHA-256 currently in use are in
`docs/specs/170-binaries-packaging.md` → Implementation notes; record any change there.

## dist-win-x64/ (installer)

`npm run fetch:bins` fills `dist-win-x64/` with the pinned shipping binaries (LGPL ffmpeg,
whisper-cli patched for UTF-8, yt-dlp) after checking their SHA-256; downloads are cached in
`.cache/`. The installer bundles this folder, not `win-x64/` (SPEC-170 M5).
