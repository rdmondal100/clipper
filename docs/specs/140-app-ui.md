# SPEC-140: App UI — projects, new project, progress

| | |
|---|---|
| **Status** | Done, except two manual checks: clicking Quit in the close dialog, and bn/hi runs (see Implementation notes) |
| **Milestone** | M3 |
| **Depends on** | SPEC-001, SPEC-120, SPEC-130, SPEC-155 |
| **Code** | `src/renderer/src/pages/` (`ProjectsPage`, `NewProjectPage`, `ProjectPage`, `settings/`), `components/`, `store/`, `hooks/`, `lib/` |

## Goal

Someone who has never seen the CLI can go from a video file to finished clips: pick the video and
the language, start, watch the progress, open the clips.

## Non-goals

- The review editor (trim, caption edits, re-render one clip) — SPEC-150, M4. M3 only lists the
  finished clips and opens them.
- URL import (SPEC-190, M5; built there as the Video field's Link tab). "Detect the language for me" (SPEC-001 R2) — later.
- A time estimate before starting ("About 25 min on this PC"): it needs SPEC-180's measurements.
- A tray icon. Closing during a job asks instead (R9).
- A Bangla/Hindi UI (M6). Strings are English, all in `lib/strings.ts` (SPEC-001 R18).

## Screens

A top bar (app name, **Projects**, **Settings**) and one page at a time. Navigation is a small
Zustand store (`{ page: "projects" } | { page: "new", sourcePath? } | { page: "project", id } |
{ page: "settings" }`); no router dependency.

1. **Projects** — a grid of cards: thumbnail (the first clip's, else a film icon), name, language
   badge in its own script (বাংলা / English / हिन्दी), created date, status badge. Empty state: a
   big "New project" button and a drop target. Dropping a video anywhere on the page opens
   New project with that file.
2. **New project** — one form:
   - video: drop a file or **Browse**; shows the file name;
   - **language, required**: three big toggle buttons বাংলা · English · हिन्दी, pre-selected with
     the last used language (none the first time);
   - platforms (checkboxes from the presets), number of clips (1–30), length range (min/max s),
     content type (optional) — pre-filled from the Output defaults (SPEC-155);
   - the AI setup this project will use: LLM name + privacy label (SPEC-110 R8), transcription for
     the chosen language, with a link to Settings;
   - preflight problems for the chosen language (SPEC-120 R12) in an alert; **Make clips** is
     disabled while there are any.
   **Make clips** creates the project, starts its job and opens the project page.
3. **Project** — the project's name, language and video name, then:
   - while queued/running: the stage list (Prepare video, Transcribe, Find sentences, Find
     highlights, Fit clip edges, Captions, Render) with done / current / waiting icons, the current
     stage's bar and note (e.g. "Rendering clip c02"), an overall bar with elapsed time and ETA,
     and **Cancel**;
   - warnings from the job, shown inline;
   - failed: an alert with the stage and message, and **Retry** (a new job that resumes);
     cancelled: **Continue**, the same thing;
   - done: the clips (thumbnail, title and hook with `lang`, length, score, flags such as
     "Starts mid-thought"), each with **Play** and **Show in folder**, plus **Open exports folder**.
   - **Delete project** (confirm dialog: the folder goes to the Recycle Bin; the source video stays).

## Rules

- R1. Main owns state; the renderer mirrors it: `useProjectsStore` + `useProjectsSync`,
  `useJobsStore` + `useJobsSync` (initial `job:list`, then `job:changed` / `job:progress`
  pushes), `useSettingsStore`. Pages read stores; actions call `window.clipper` and refresh.
- R2. A project's status comes from its latest job (`lib/status.ts`, pure): no job → "Not
  started"; queued → "Waiting"; running → "Making clips · 42%"; done → "Ready · N clips";
  failed → "Failed"; cancelled → "Stopped".
- R3. The New project form can't be submitted without a video and a language, and while
  preflight reports problems; the submit button says why in a line below it.
- R4. Every element showing transcript-derived text (titles, hooks) sets `lang` to the project
  language; language names set their own `lang` (SPEC-001 R17).
- R5. All strings come from `lib/strings.ts`; components never contain user-facing literals.
- R6. Built from shadcn/ui components (`npx shadcn add …`), Tailwind 4, lucide icons.
- R7. ETA (pure, `lib/eta.ts`): shown once overall ≥ 3 % and 10 s have passed, as
  elapsed × (1 − p) / p, rounded to minutes ("About 12 min left"; "Less than a minute").
- R8. Stage list (pure, `lib/stages.ts`): stages before the job's current stage are done, the
  current one is running, later ones wait; on `done` all are done; per-clip stages show the clip
  id in the note.
- R9. Closing the window while a job runs asks: "Clipper is still making clips. Quit anyway? The
  job continues from where it stopped next time you open Clipper." **Keep working** (default) /
  **Quit**. Quit pauses the job (SPEC-120 R10) and exits.

## Language notes

The language choice is required and drives transcription and the clip text. Native names are
always in their own script. Titles and hooks keep their script; text is never truncated mid
grapheme (CSS `line-clamp` cuts at line ends, not inside a word).

## Errors

Results from main (`{ ok: false, message }`) appear in an alert on the page that made the call.
A job failure appears on the Project page (R2's "Failed" plus the stage and message).

## Acceptance criteria

- [x] New project can't start without a video or a language, or while preflight has problems.
- [x] Project status per R2 for every job status (`status.test.ts`).
- [x] Stage list per R8, including skipped (cached) stages and per-clip notes (`stages.test.ts`).
- [x] ETA per R7 (`eta.test.ts`).
- [ ] Closing the window during processing asks; Quit pauses the job, which resumes on the next
      start (decided: no tray icon; R9).
- [x] A failed job shows the stage, the message and a Retry that resumes (not restarts).
- [ ] End-to-end check on the built app: Settings (provider + key), New project with a real video,
      progress updates live, clips listed and playable. Screenshots of each page for bn, en, hi
      titles.

## Test plan

Pure renderer helpers (`lib/status.ts`, `lib/stages.ts`, `lib/eta.ts`) under Vitest in Node.
The pages are checked end to end on the built app driven over the Chrome DevTools Protocol
(`--remote-debugging-port`), with screenshots.

## Implementation notes

- Code: `App.tsx` (shell + current page), `components/` (`AppShell`, `LanguageBadge`,
  `StatusBadge`, `PrivacyLabel`, `ErrorAlert`), `hooks/useSync.ts` (loads the mirrors, listens to
  `job:changed` / `job:progress`, refreshes the project list when a run ends),
  `hooks/useFileDrop.ts`, `store/` (`navStore`, `jobsStore`, `projectsStore`, `settingsStore`),
  `lib/` (`api`, `strings`, `status`, `stages`, `eta`), `pages/` (`ProjectsPage`, `NewProjectPage`,
  `ProjectPage`, `settings/*` for SPEC-155). The M0 placeholders `useAppInfo` and `appStore` are
  gone.
- shadcn components added with `npx shadcn@4.23.0 add …`: alert, alert-dialog, button, checkbox,
  dialog, dropdown-menu, input, label, progress, radio-group, select, separator, skeleton, tabs,
  toggle, toggle-group, tooltip. No new npm dependency (radix-ui was already installed).
- `ProjectSummary` gained `clipCount` (SPEC-130 updated) so the list can say "Ready · 5 clips".
- The stage list shows the stages the pipeline really runs today (no reframe until SPEC-080).
  Elapsed time and ETA count from the job's first start (`startedAt` survives a requeue).
- New project re-runs `job:preflight` when the language changes and whenever the window regains
  focus, because the fix (a model file, a key) usually happens outside the page.
- Drag and drop goes through `window.clipper.pathForFile` (Electron `webUtils`).
- Close guard (R9): `mainWindow.ts` takes a `closeGuard`; `index.ts` asks with a native message box
  while `jobs.isBusy()`, and on Quit awaits `jobs.pause()` before closing.

**End-to-end check (2026-11-28, built app over CDP, `--user-data-dir` in the scratch folder):**

- Source: a 94.6 s English talk synthesized with Windows' SAPI voice over a 1920×1080 testsrc2
  video, named `আমার talk.mp4` (Bangla + space in the path). LLM: a local OpenAI-compatible stand-in
  server that answers Test connection and the highlights prompts from what the prompt says, so the
  real HTTP path (AI SDK, structured output) ran. Transcription: local whisper `base`.
- Through the UI: added the provider in the dialog (OpenAI-compatible), Test connection passed all
  five checks, set English to whisper `base` and saved, dropped the video onto New project
  (CDP drag event with a file), chose English, Make clips. Progress updated live; the run made 2
  clips with burned-in captions and thumbnails; the Projects card shows the thumbnail and
  "Ready · 2 clips". The projects folder was set through `settings:update` because native folder
  pickers can't be driven over CDP.
- Kill during transcribe (process killed) and reopen: the job was running again at once, and its
  log says "Skipped ingest (cached)".
- Failure and Retry: with the LLM server stopped, the page showed "Failed while: Find highlights"
  with SPEC-110's "Can't reach Fake LLM…" message; after starting it, Retry's log skipped ingest,
  transcribe and segment and the run finished.
- Close guard: a real WM_CLOSE (what the X button sends) during a job left the app running with
  the question shown. A `window.close()` from the page itself is not guarded, but our page never
  calls it.

**Not checked automatically (to do by hand):** clicking **Quit** in that native dialog (SendKeys
didn't reach it; the pause logic itself is covered by `queue.test.ts`), **Play** opening the
default player (it calls `shell.openPath` on a file the render tests already verify), and bn/hi
runs with native-script titles: those need a Bangla/Hindi recording, a large whisper model or a
cloud transcription key, and a real LLM. The UI's Bangla/Hindi text (language buttons, badges,
project names, Test connection's language lines) renders correctly in the screenshots.
