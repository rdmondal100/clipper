# SPEC-130: IPC contract

| | |
|---|---|
| **Status** | Done (M3 channels), except the 2-hour seek check (M4, with the player) |
| **Milestone** | M3 |
| **Depends on** | SPEC-002, SPEC-120, SPEC-155 |
| **Code** | `src/shared/types.ts`, `src/main/ipc.ts`, `src/main/utils/ipc.ts`, `src/preload/index.ts`, `src/main/protocol.ts`, `src/main/mediaPath.ts` |

## Pattern (same as WorkPulse — fixed)

- Every request/response channel is a key of `EventPayloadMapping` in `src/shared/types.ts` with
  `{ request; response }` types; every push channel is a key of `EventPushMapping`.
- Main registers handlers only in `src/main/ipc.ts` with `ipcMainHandle` (which validates the
  sender frame). The preload exposes one object, `window.clipper`, typed as `ClipperApi`.
- Responses that can fail are results: `{ ok: true; … } | { ok: false; message: string }`.
- Channel names: `area:action`, kebab-case actions (`project:create`, `clip:re-render`).

## Rules

- R1. Every request from the renderer is parsed with a Zod schema in `ipc.ts` before use
  (CLAUDE.md: outside data). A request that doesn't parse gets `{ ok: false, message }` on
  channels that return results, and is rejected otherwise.
- R2. Handlers never throw to the renderer: failures become `{ ok: false, message }` with a
  message a user can act on. Unexpected errors are logged in main and returned as "Something went
  wrong: <message>".
- R3. Keys only go renderer → main (`provider:set-key`); no response or push ever contains one.
- R4. The preload exposes `window.clipper = { invoke(channel, request?), on(channel, listener),
  pathForFile(file) }`. `invoke` and `on` forward only the channels below (a runtime list that the
  compiler checks against the mappings) and reject any other name. `pathForFile` is Electron's
  `webUtils.getPathForFile`, because a sandboxed page can't read `File.path` for drag and drop.

## M3 channels

| Channel | Request → Response |
|---|---|
| `app:get-info` | – → `{ version, isDev, versions: { electron, chrome, node } }` |
| `dialog:pick-video` | – → `{ path, name } \| null` (null: cancelled) |
| `dialog:pick-folder` | – → `string \| null` |
| `project:list` | – → `ProjectSummary[]` (newest first) |
| `project:get` | `{ id }` → `ProjectDetail \| null` |
| `project:create` | `({ sourcePath } | { importId }) & { language, settings }` → `Result<{ project: ProjectSummary }>` (`importId`: SPEC-190) |
| `project:delete` | `{ id }` → `Result` |
| `project:move-all` | `{ root }` → `Result<{ moved, failed }>` (SPEC-155 R21) |
| `project:open-folder` | `{ id, sub?: "exports" }` → `Result` |
| `clip:reveal` | `{ projectId, file }` → `Result` (shows the file in Explorer; `file` is project-relative) |
| `clip:open` | `{ projectId, file }` → `Result` (opens it in the default player) |
| `job:list` | – → `Job[]` (the latest job of every project) |
| `job:start` | `{ projectId }` → `Result<{ job: Job }>` |
| `job:cancel` | `{ jobId }` → `Result` |
| `job:preflight` | `{ language }` → `{ problems: string[] }` (SPEC-120 R12) |
| `settings:get` | – → `SettingsView` |
| `settings:update` | `SettingsPatch` → `Result<{ settings: SettingsView }>` |
| `provider:set-key` | `{ providerId, key }` → `Result` |
| `provider:clear-key` | `{ providerId }` → `Result` |
| `provider:test` | `{ providerId }` → `Result<{ report: ConnectionReport }>` |
| `hardware:get-profile` | – → `HardwareProfile` |
| **push** `job:changed` | `Job` |
| **push** `job:progress` | `JobProgress` |

SPEC-190 adds `import:start` (`{ url, rightsConfirmed: true }` → `Result<{ importId }>`),
`import:cancel` (`{ importId }` → `Result`), `import:current` (– → `ImportState | null`),
`import:update-downloader` (– → `Result<{ message }>`) and the push `import:changed` (`ImportState`).

`ProjectSummary = { id, name, dir, language, sourceName, createdAt, clipCount, thumbnail?: string }`
(`thumbnail` is a `media://` URL, the first exported clip's thumbnail).
`ProjectDetail = ProjectSummary & { settings: Project["settings"], clips: ClipResult[],
sourceMissing: boolean }` with `ClipResult = { id, title, hook, start, end, total, flags,
thumbnail?: string, files: { presetId, video, thumbnail }[] }` read from `stages/clips.json` and
`exports/<clipId>.meta.json` (parsed with their schemas).

Later milestones add `clip:list`, `clip:update`, `clip:re-render`, `clip:export`,
`project:relink` (M4) and the onboarding channels (M5).

## The `media://` protocol

- The sandboxed renderer can't load `file://` files. `protocol.ts` registers `media://` with
  `protocol.handle` before the window loads.
- R5. URLs are `media://project/<projectId>/<project-relative path>`. `resolveMediaPath` (pure,
  in `mediaPath.ts`) looks up the project folder and returns the absolute path, or nothing when the
  decoded path is absolute, contains `..` segments, uses backslashes or a drive letter, or resolves
  outside the project folder. Anything else gets 404.
- R6. Range requests (`bytes=a-b`, `bytes=a-`, `bytes=-n`) answer 206 with `Content-Range`;
  a range past the end answers 416. Content types by extension: mp4, jpg, png, json.
- R7. The CSP in `index.html` allows `media-src media:` and `img-src media:`.

## Acceptance criteria

- [x] Every channel in `ipc.ts` exists in `EventPayloadMapping` and in the preload (compile-time:
      `ClipperApi` is derived from the mapping, so a missing one fails `typecheck`).
- [x] `resolveMediaPath` refuses `..`, encoded `%2e%2e`, absolute paths, backslashes, drive letters
      and unknown projects (`mediaPath.test.ts`).
- [x] `parseRange` handles the three forms, clamps the end and rejects out-of-range starts.
- [x] Request schemas reject bad input with a result, not an exception (`ipcSchemas.test.ts`).
- [ ] (M4, with the player) Seeking to the last minute of a 2-hour proxy starts playback within 1 s.

## Implementation notes (M3)

- `shared/types.ts` holds the mappings plus `RequestOf`, `ResponseOf` and `InvokeArgs` (no argument
  for `void` requests). `shared/channels.ts` lists the channel names at runtime with
  `satisfies Record<InvokeChannel, true>`, so adding a channel to the mapping without listing it
  (or the reverse) fails `typecheck`.
- `ipc.ts` builds one handler per channel in an object typed `{ [K in InvokeChannel]: … }`, so a
  missing handler fails `typecheck` too. `ipcSchemas.ts` has one Zod schema per channel (`null` for
  no request); its test checks it covers every channel name.
- `RESULT_CHANNELS` lists the channels whose response is a `Result`: for those, a bad request or an
  unexpected error comes back as `{ ok: false, message }`; other channels reject the promise. A bad
  request's message names the field and the problem but never echoes the value (a key could be in
  it).
- `provider:set-key` only accepts ids of saved providers ("Save this provider first"), so keys
  can't pile up for providers that don't exist.
- `project:create` also saves the language as `lastLanguage` (SPEC-140 pre-selects it).
- `media://` is registered as privileged (`standard`, `secure`, `supportFetchAPI`, `stream`) before
  `ready`. The page's CSP keeps `connect-src 'self'`, so the page can't `fetch` media URLs, only
  load them in `<img>` and `<video>`. The URL parser already removes `..` segments; the resolver
  still refuses any it sees, plus encoded slashes and backslashes.
- `index.ts` is the composition root: database (error dialog and quit when it can't open), key
  store, settings, presets (read once), the job queue with `job:changed` / `job:progress`
  broadcasts, projects, the media protocol, IPC, and the window with SPEC-140's close guard. It
  calls `jobs.recover()` last.
- Checked on the built app over the DevTools protocol (2026-11-28): every read channel answers,
  a bad request gets a result, an unknown channel is rejected by the preload, hardware detection
  finds the Intel GPU and `h264_qsv`, and a `media://` URL for an unknown project fails to load.
