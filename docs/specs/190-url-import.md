# SPEC-190: URL import and rights

| | |
|---|---|
| **Status** | Done, except the manual check in the running app (owner) |
| **Milestone** | M5 |
| **Depends on** | SPEC-010, SPEC-030, SPEC-130, SPEC-140, SPEC-170 |
| **Code** | `src/main/media/ytdlp.ts` (no Electron), `src/main/imports/` (service), `project:create` in `src/main/projects/service.ts`, `src/renderer/src/pages/NewProjectPage.tsx` |

## Goal

Let creators import **their own** videos from a link (e.g. their YouTube channel) instead of
finding the original file.

## Decision on the open question

Keep it in v1 (decided 2026-11-30 by the agent, under the 2026-11-29 ownership change). It is a
small, contained feature, creators asked for it, and the rights checkbox plus the wording (R5) keep
it to the creator's own videos. If M6 shows abuse or platform trouble, it can be hidden behind a
setting without touching the pipeline.

## Flow

1. New project → Video → **Link** tab. The user pastes a link, ticks "I own this video or have
   permission to clip it", and clicks **Download**.
2. Main runs yt-dlp into a staging folder `<projectsRoot>/.imports/<importId>/`, pushing progress.
   The user can cancel.
3. When the download is done, the page shows the video's title, and the rest of the form works as
   with a file (the webcam box picker reads the downloaded file).
4. **Make clips** calls `project:create` with the `importId` instead of a path. Main moves the file
   into the new project as `media/source.mp4` (`source.copied: true`), names the project after the
   video's title, and stores `rights: { confirmedAt, url }` in `project.json`.

## Rules

- R1. Every URL import requires ticking "I own this video or have permission to clip it." The
  request carries `rightsConfirmed: true` (anything else is rejected). The time the download was
  started and the URL are stored in `project.json` as `rights`.
- R2. Download the best format up to 1080p, preferring H.264 + AAC, merged or remuxed to MP4
  (`media/source.mp4` in the project, via the staging folder). Progress is pushed at most 4 times a
  second; cancel kills yt-dlp and its child processes and deletes the staging folder.
- R3. No cookies/login support in v1 (private videos: download the file yourself). yt-dlp runs with
  `--ignore-config`, so a user's own yt-dlp config can't add cookies or change the output.
- R4. yt-dlp breaks when sites change: when a download fails with an extractor error (or an
  unrecognised error), the page shows **Update the downloader**, which runs `yt-dlp -U` on the
  bundled exe (the installer is per-user, so the folder is writable) and reports the new version.
- R5. The UI describes this as importing your own videos. Downloading content you don't own may
  break the site's terms and copyright law; platforms also penalise re-uploaded ("inauthentic")
  content.
- R6. Only `http:` and `https:` links. One video per link: a playlist or channel link imports only
  its first video (`--no-playlist --playlist-items 1`). Live streams that haven't ended are refused.
- R7. One import at a time. Starting a new one deletes the previous unused download. Staged
  downloads never outlive the app: `.imports` under the projects folder is emptied at start-up.
- R8. The URL is passed after `--`, so a link can never be read as a yt-dlp option.

## Errors

| Case | User sees | Update button |
|---|---|---|
| Not http(s) / not a URL | "Paste a link that starts with http:// or https://." | no |
| Unsupported URL | "Clipper can't download from this link. Download the video yourself and pick the file instead." | no |
| Private / login / members-only | "This video needs a login. Download it yourself and pick the file instead." | no |
| Unavailable / removed | "This video is unavailable. Check the link." | no |
| Live stream not ended | "This is a live stream that hasn't ended. Import it after it ends." | no |
| Network | "Couldn't reach the site. Check your internet connection and try again." | no |
| Disk full | "Not enough disk space on the projects drive for this video." | no |
| Extractor error / anything else | "The downloader couldn't read this page. Sites change often: update the downloader and try again." | yes |
| yt-dlp missing | "The downloader is missing. Reinstall Clipper." | no |

## Acceptance criteria

- [x] The yt-dlp arguments match the snapshot: format/sort up to 1080p, MP4 output, `--ignore-config`,
      no playlist, no live, `--ffmpeg-location`, and the URL after `--`.
- [x] Progress lines are parsed into bytes and a fraction across the video and audio downloads;
      title and final file path come from `--print` lines; lines with bn/hi titles keep their text.
- [x] Every row of the error table is recognised from a real yt-dlp error line.
- [x] `import:start` rejects a missing rights confirmation and non-http(s) links (IPC schema).
- [x] A finished import becomes a project: `media/source.mp4`, `copied: true`, `rights` stored,
      named after the title, staging folder gone.
- [x] Cancel kills the process tree (a child that started a grandchild) within 2 s and removes the
      staging folder.
- [x] Starting a second import deletes the first one's unused download; start-up empties `.imports`.
- [x] Update runs `yt-dlp -U` and reports the version line.
- [ ] Manual (owner): import one of your own YouTube videos in the running app and make clips.

## Test plan

- Unit: argument builder, line parser, error classifier (recorded yt-dlp error lines), import
  service with a fake runner, `createProject` with a moved source, IPC schemas.
- Process: `runTool` with `killTree` on a node child that spawns a grandchild.
- No network tests (CLAUDE.md / owner: no heavy tests).

## Implementation notes

API:

- `src/main/media/ytdlp.ts` (no Electron): `buildDownloadArgs(url, dir, ffmpegPath)`,
  `parseLine(line)`, `createProgressTracker()`, `classifyError(stderr)`,
  `downloadVideo({ ytDlp, ffmpeg }, { url, dir, signal, onProgress, onTitle })` →
  `{ ok: true, path, title } | { ok: false, kind, detail }` (rejects only on abort), and
  `updateYtDlp(bin, signal)`.
- `src/main/imports/` (no Electron): `createImportService({ stagingRoot, download, update, onChange, log })`
  with `start`, `cancel`, `current`, `finished`, `release`, `cleanup`, `updateDownloader`. The project
  service gets it as `imports` and calls `finished(id)` / `release(id)` around `createProject`.
- `createProject` takes `moveSource: true` (rename, copy + delete across drives) and `rights`. If
  creation fails after the move, the file is moved back to the staging folder, so the user can
  retry without downloading again.
- `runTool` gained `env` and `killTree`. With `killTree`, `spawn` gets no `signal`; on abort we run
  `taskkill /PID <pid> /T /F` (Windows) while the parent still exists. Spawn's own kill would end
  the parent first and orphan its children: `yt-dlp.exe` is a PyInstaller exe that runs Python in a
  second process, and that process starts ffmpeg for merging.
- Renderer: `components/UrlImport.tsx`, `store/importStore.ts` (mirrored by `useSync`), and File/Link
  tabs on the Video field. The page opens on Link when an import is running or finished.

Exact yt-dlp flags (see the snapshot in `ytdlp.test.ts`):

```
--ignore-config --no-playlist --playlist-items 1 --match-filter !is_live
-f bv*+ba/b -S res:1080,vcodec:h264,acodec:aac --merge-output-format mp4 --remux-video mp4
--ffmpeg-location <bin dir> --no-mtime --no-part --socket-timeout 30 --encoding utf-8
--quiet --progress --newline --no-simulate
--progress-template "download:[clipper-progress] %(progress.downloaded_bytes)s %(progress.total_bytes,progress.total_bytes_estimate)s"
--progress-template "postprocess:[clipper-post] %(progress.postprocessor)s"
--print "before_dl:[clipper-title] %(title)s"
--print "before_dl:[clipper-sizes] %(requested_formats.0.filesize,…approx)s %(requested_formats.1.filesize,…approx)s %(filesize,filesize_approx)s"
--print "after_move:[clipper-file] %(filepath)s"
-o <staging>/source.%(ext)s -- <url>
```

Gotchas:

- **Overall size:** in a progress template, `info.filesize` is the size of the file being downloaded
  now (video, then audio), not the total. A real run showed the bar stop at 99 % after the video
  part. The total comes from the `[clipper-sizes]` print instead (video + audio of the chosen
  formats, or the single format's size). The tracker adds the finished file's bytes when the
  counter drops back to 0, never reports a total below what has arrived, and caps at 0.99 until
  the file exists.
- **`-S res:1080`** prefers the largest resolution ≤ 1080p but still picks a larger one if nothing
  smaller exists. H.264 + AAC are preferred over VP9/AV1 at the same resolution. A single-file WebM
  is remuxed, not re-encoded.
- **Live streams:** `--match-filter !is_live` makes yt-dlp skip the video and exit 0 without
  printing `[clipper-file]`, so "no file" reads as `live`. Upcoming streams and premieres fail
  with "This live event will begin…", which is also `live`.
- **Encoding:** `PYTHONIOENCODING=utf-8`, `PYTHONUTF8=1` and `--encoding utf-8`, so bn/hi titles
  survive the Windows console code page.
- **Which errors offer the update (R4):** only `extractor`, which is also the fallback for anything
  not recognised. YouTube's "Sign in to confirm you're not a bot" counts as `login`: an update
  rarely fixes it, and v1 has no cookies (R3).
- **Staging and settings:** staging sits under the *current* projects folder (rename = instant).
  If the projects folder is changed mid-import, `moveFile` falls back to copy + delete. `cleanup`
  at start-up only empties `.imports` under the current folder; a `.imports` left under an old
  projects folder stays until the user deletes it (rare; not worth tracking old roots).
- **Update in place:** the installer is per-user (`perMachine: false`), so `resources/bin` is
  writable and `yt-dlp -U` replaces the exe where it is. Reinstalling Clipper brings back the
  pinned version from SPEC-170.
- **Download runs in main,** like the whisper model downloads: the work happens in the yt-dlp child
  process, and main only parses its lines (≤ 4 pushes a second).
- **No new dependency.**

Tests: `media/ytdlp.test.ts` (args snapshot, parser, tracker using the byte counts of a real run,
13 real error lines), `media/process.test.ts` (tree kill: a child that started a grandchild,
both gone within 2 s; env), `imports/service.test.ts` (fake downloader: progress → done →
project with `rights`, failures, cancel, one at a time, replace, start-up cleanup, update),
`pipeline/project/create.test.ts` (moved source), `ipcSchemas.test.ts` (rights, http(s) only,
`importId`). One manual check against real yt-dlp (not in the suite: it needs the network) downloaded
a 19 s YouTube video: title, sizes and file lines parsed, and video + audio merged into
`source.mp4` (744 KB).
