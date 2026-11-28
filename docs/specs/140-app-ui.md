# SPEC-140: App UI — projects, new project, progress

| | |
|---|---|
| **Status** | Ready |
| **Milestone** | M3 |
| **Depends on** | SPEC-001, SPEC-120, SPEC-130, SPEC-155 |
| **Code** | `src/renderer/src/pages/` (`ProjectsPage`, `NewProjectPage`, `ProjectPage`, `settings/`), `components/`, `store/`, `hooks/`, `lib/` |

## Goal

Someone who has never seen the CLI can go from a video file to finished clips: pick the video and
the language, start, watch the progress, open the clips.

## Non-goals

- The review editor (trim, caption edits, re-render one clip) — SPEC-150, M4. M3 only lists the
  finished clips and opens them.
- URL import (SPEC-190, M5). "Detect the language for me" (SPEC-001 R2) — later.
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

- [ ] New project can't start without a video or a language, or while preflight has problems.
- [ ] Project status per R2 for every job status (`status.test.ts`).
- [ ] Stage list per R8, including skipped (cached) stages and per-clip notes (`stages.test.ts`).
- [ ] ETA per R7 (`eta.test.ts`).
- [ ] Closing the window during processing asks; Quit pauses the job, which resumes on the next
      start (decided: no tray icon; R9).
- [ ] A failed job shows the stage, the message and a Retry that resumes (not restarts).
- [ ] End-to-end check on the built app: Settings (provider + key), New project with a real video,
      progress updates live, clips listed and playable. Screenshots of each page for bn, en, hi
      titles.

## Test plan

Pure renderer helpers (`lib/status.ts`, `lib/stages.ts`, `lib/eta.ts`) under Vitest in Node.
The pages are checked end to end on the built app driven over the Chrome DevTools Protocol
(`--remote-debugging-port`), with screenshots.
