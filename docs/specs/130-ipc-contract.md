# SPEC-130: IPC contract

| | |
|---|---|
| **Status** | Ready (M3 channels); M4–M5 channels are added by their specs |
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
- R4. The preload exposes exactly the channels below, plus `pathForFile(file)` (Electron's
  `webUtils.getPathForFile`, because a sandboxed page can't read `File.path` for drag and drop).

## M3 channels

| Channel | Request → Response |
|---|---|
| `app:get-info` | – → `{ version, isDev, versions: { electron, chrome, node } }` |
| `dialog:pick-video` | – → `{ path, name } \| null` (null: cancelled) |
| `dialog:pick-folder` | – → `string \| null` |
| `project:list` | – → `ProjectSummary[]` (newest first) |
| `project:get` | `{ id }` → `ProjectDetail \| null` |
| `project:create` | `{ sourcePath, language, settings }` → `Result<{ project: ProjectSummary }>` |
| `project:delete` | `{ id }` → `Result` |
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

`ProjectSummary = { id, name, dir, language, sourceName, createdAt, thumbnail?: string }`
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

- [ ] Every channel in `ipc.ts` exists in `EventPayloadMapping` and in the preload (compile-time:
      `ClipperApi` is derived from the mapping, so a missing one fails `typecheck`).
- [ ] `resolveMediaPath` refuses `..`, encoded `%2e%2e`, absolute paths, backslashes, drive letters
      and unknown projects (`mediaPath.test.ts`).
- [ ] `parseRange` handles the three forms, clamps the end and rejects out-of-range starts.
- [ ] Request schemas reject bad input with a result, not an exception (`ipcSchemas.test.ts`).
- [ ] (M4, with the player) Seeking to the last minute of a 2-hour proxy starts playback within 1 s.
