# SPEC-155: Settings, hardware profiles and onboarding

| | |
|---|---|
| **Status** | Done (M3 part); M5 part (onboarding, model downloads) Done |
| **Milestone** | M3 (settings, profiles), M5 (onboarding, model downloads) |
| **Depends on** | SPEC-100 (encoders), SPEC-110, SPEC-120 (settings table), SPEC-170; SPEC-180 (final default models) |
| **Code** | `src/main/settings/` (`store.ts`, `view.ts`), `src/main/hardware/` (`profile.ts`, `detect.ts`), `src/renderer/src/pages/settings/` |

## Goal

Good defaults for each PC, so most users never have to understand models; and one place to set
the AI providers, keys, transcription per language and output defaults.

## Non-goals (M3)

- Downloading, deleting or verifying whisper models (M5). M3 lists the models already in the
  models folder and says where to put a missing one.
- Onboarding (M5).
- Final default models per language (SPEC-180 / ADR-0007). M3 uses the registry's provisional
  `recommendedWhisperModel`.
- Choosing the encoder or thread count by hand (later). M3 shows what was detected.
- Caption style presets (SPEC-090 M2).

## Inputs and outputs

### Stored settings (`AppSettingsSchema` in `src/shared/schemas.ts`, one row `settings.key = "app"`)

```ts
{
  schemaVersion: 1,
  projectsRoot?: string,                       // absent: Documents\Clipper\Projects (SPEC-010)
  llm: { providers: LlmProviderConfig[], activeId?: string },
  transcription: {
    providers: CloudTranscriptionConfig[],     // openai-compatible-transcription entries
    byLanguage: Partial<Record<LanguageCode,
      { kind: "local", model: WhisperModel } | { kind: "cloud", providerId: string }>>,
  },
  defaults: { presets: PresetId[], clipCount: number, minSec: number, maxSec: number },
  lastLanguage?: LanguageCode,
}
```

Defaults when nothing is stored: no LLM providers, no cloud transcription, every language local
with its registry `recommendedWhisperModel`, presets `["youtube-shorts"]`, 10 clips, 20–60 s.

### What the renderer sees (`SettingsView`, SPEC-110 R6)

The stored settings, plus: providers with `{ key: { hasKey, last4? }, privacy }` instead of keys
(`rendererProviders`), `installedWhisperModels: WhisperModel[]`, `modelsDir`, `projectsRootDefault`,
and `presets: { id, label }[]` from `presets.json`.

### Hardware (`HardwareProfile`)

```ts
{ profile: "lite" | "balanced" | "power", gpus: { name: string; vramGb?: number }[],
  ramGb: number, threads: number, encoder?: Encoder, reasons: string[] }
```

## Rules

**Settings**

- R1. `createSettingsStore({ db })` reads the `"app"` row and parses it with `AppSettingsSchema`;
  a missing or invalid row gives the defaults (an invalid one is logged as a warning, not thrown).
- R2. `update(patch)` merges a partial object section by section (`llm`, `transcription`,
  `defaults` replace their whole section), validates the result and saves it. Invalid input is
  rejected with the validation message; nothing is saved.
- R3. Provider ids are unique within their list. `llm.activeId` must name an LLM provider, and every
  `byLanguage` cloud entry must name a transcription provider; otherwise `update` rejects.
- R4. When an update removes a provider, its key is removed from the key store too.
- R5. `defaults` follow the project rules: 1–30 clips, `minSec < maxSec`, at least one preset.
- R6. Keys are set and cleared only through the key store (SPEC-110 R5), never through `update`.
  The view never contains a key.
- R7. **Test connection** runs SPEC-110 R7's checks on a saved LLM provider with its saved key and
  returns the report. It can be cancelled and times out per SPEC-110 R4.

**Hardware profile**

- R8. Detection: GPU names from `app.getGPUInfo("basic")`; VRAM from `nvidia-smi` when an NVIDIA
  GPU is present (other vendors: unknown); total RAM and `os.availableParallelism()`; the encoder
  from SPEC-100 R1's test. Detection runs once per app start, lazily, and never blocks the window.
- R9. `recommendProfile` (pure): **power** with ≥ 12 GB VRAM, **balanced** with 6–12 GB, otherwise
  **lite**. Unknown VRAM counts as lite. `reasons` says why in one line each ("NVIDIA RTX 3060,
  12 GB VRAM").

| Profile | Detected when | Transcription default | LLM default | Encoder |
|---|---|---|---|---|
| Lite | no usable GPU, < 6 GB or unknown VRAM | cloud if a key exists, else local `small` (en) / warn for bn, hi | cloud if a key exists, else a small local model | software |
| Balanced | 6–12 GB VRAM | local `large-v3-turbo` | local 7–9B model | GPU encoder |
| Power | ≥ 12 GB VRAM | local `large-v3` | local 12B+ model or cloud | GPU encoder |

In M3 the profile is shown with its recommendation text; it doesn't change settings by itself.
Final per-language defaults come from SPEC-180.

**Settings page (renderer)**

- R10. Sections as tabs: **AI for finding clips**, **Transcription**, **Output**, **Performance**,
  **About**.
  1. *AI for finding clips*: the provider list (label, model, context size, privacy label per
     SPEC-110 R8, key status "Key saved ··abcd" / "No key"), which one is active, add / edit /
     delete, a write-only key field, **Test connection** showing each check and each language.
  2. *Transcription*: one row per language (native name): "On this PC — whisper `<model>`" for
     each installed model, the recommended one marked, or a cloud provider. A missing model says
     "Put ggml-`<model>`.bin in `<modelsDir>`". Cloud transcription providers can be added with
     label, base URL (default Groq), model and key.
  3. *Output*: default platforms, number of clips, length range, projects folder (folder picker, R20).
  4. *Performance*: the detected profile, GPUs, RAM, threads, encoder and the reasons.
  5. *About*: app, Electron, Chromium and Node versions.
- R11. Edits save on an explicit **Save** per form; errors from main are shown next to the form.

## Language notes

Transcription is chosen per language, because local quality differs so much (SPEC-180). Language
names are shown in their own script with `lang` set.

## Errors

| What | User sees |
|---|---|
| Invalid patch (duplicate id, min ≥ max, unknown active id) | The validation message next to the form; nothing saved |
| Key can't be encrypted | SPEC-110's message ("Windows can't encrypt data…"); nothing saved |
| Test connection fails | The failing check with SPEC-110's message (e.g. "Ollama isn't running") |
| nvidia-smi missing or slow (> 3 s) | VRAM unknown; profile lite with the reason "VRAM unknown" |

## Acceptance criteria (M3)

- [x] Defaults come back from an empty database; a stored invalid row falls back to defaults
      (`store.test.ts`).
- [x] `update` validates ids, the active LLM, language assignments and length limits, and saves
      nothing on error.
- [x] Removing a provider removes its key.
- [x] The view never contains a key (checked by searching the serialized view for the key).
- [x] Installed whisper models are listed from the models folder.
- [x] `recommendProfile` picks lite/balanced/power at the boundaries (5.9 / 6 / 11.9 / 12 GB and
      unknown) (`profile.test.ts`).
- [x] Manual (SPEC-140 end-to-end check): add a provider and key in the Settings page, test the
      connection, pick transcription per language.

## Implementation notes (M3)

- Main side: `settings/store.ts` (R1–R6), `settings/view.ts` (`SettingsView`, installed models),
  `settings/resolve.ts` (defaults, active LLM, transcription per language; shared with SPEC-120),
  `settings/testProvider.ts` (R7), `hardware/profile.ts` (R9, pure), `hardware/detect.ts` (R8).
  Schemas: `AppSettingsSchema`, `SettingsPatchSchema`, `TranscriptionChoiceSchema`,
  `CloudTranscriptionConfigSchema`, `OutputDefaultsSchema` in `shared/schemas.ts`.
  `ConnectionReport`/`Check` moved from `ai/testConnection.ts` to `shared/types.ts` (the settings
  page shows them).
- `SettingsView.transcriptionByLanguage` always has all three languages: the stored choice, or the
  registry's model when nothing is stored, so the page shows what a job would really use.
- GPU names: `app.getGPUInfo("basic")` already has `deviceString` on Windows (checked on the build
  PC: "Intel(R) UHD Graphics 770"); "Microsoft Basic Render Driver" (vendor 0x1414) is skipped.
  `nvidia-smi` runs only when an NVIDIA device (vendor 0x10DE) is present, with a 3 s timeout.
- The encoder comes from SPEC-100's `chooseEncoder`, so the test encodes run once per app start
  and are shared with rendering.
- Settings page: `pages/settings/` (`SettingsPage` with tabs, `AiSection` with the provider
  dialog and Test connection report, `TranscriptionSection` with per-language choices and cloud
  providers, `OutputSection`, `SystemSections` for Performance and About, `shared.tsx` for the
  Save bar). A new provider gets the id `<kind>-<6 random chars>`; the first one added becomes
  the one in use. Deleting the provider in use makes the next one active.
- Checked on the built app (2026-11-28): an OpenAI-compatible provider added in the dialog passed
  Test connection with all five checks; English set to whisper `base` was saved and used by the
  job; an Anthropic provider saved with a dummy key shows "Key saved ··9f3k", and neither the
  page text nor `settings:get` contains the key (`keys.bin` holds it encrypted). Test connection
  was not run against Anthropic (it would send the dummy key out).

## Onboarding and model downloads (M5)

Approved by the agent on 2026-11-29 (ownership change, roadmap). Code: `src/main/models/`
(downloader), `src/main/ai/ollama.ts` (detection), `src/shared/whisperModels.ts` (catalog and
provisional recommendations), `src/renderer/src/pages/onboarding/`,
`src/renderer/src/components/ModelDownload.tsx`.

### Model catalog (`src/shared/whisperModels.ts`)

The official whisper.cpp files on Hugging Face
(`https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-<model>.bin`). Size and SHA-256
are the LFS values from `https://huggingface.co/api/models/ggerganov/whisper.cpp/tree/main`
(read 2026-11-29):

| Model | Bytes | SHA-256 |
|---|---|---|
| base | 147951465 | 60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe |
| small | 487601967 | 1be3a9b2063867b937e64e2ec7483364a79917e157fa98c5d94b5c1fffea987b |
| medium | 1533763059 | 6c14d5adee5f86394037b4e4e8b59f1673b6cee10e3cf0b11bbdbee79c156208 |
| large-v3-turbo | 1624555275 | 1fc70f774d38eb169993ac391eea357ef47c88757ef72ee5943879b7e8e2bc69 |
| large-v3 | 3095033483 | 64d182b440b98d5203c4f9bd541544d84c605196c4f7b845dfa11fb23594d1e2 |

### Rules (M5)

**Downloads** (`createModelDownloader({ modelsDir, fetch, freeBytes, onChange })`, no `electron`)

- R12. A download writes `ggml-<model>.bin.part` in the models folder and renames it to
  `ggml-<model>.bin` only after the size and SHA-256 match the catalog. The final file never
  exists half-written.
- R13. Resume: an existing `.part` is continued with `Range: bytes=<size>-`. A `206` answer is
  appended; a `200` answer (the server ignored the range) restarts from zero. A `.part` as large as
  or larger than the catalog size is deleted and restarted.
- R14. The hash is computed while the bytes arrive (an existing `.part` is hashed first), so the
  file isn't read twice. A wrong size or hash deletes the `.part` and fails with "The download was
  damaged. Try again."
- R15. Before any request, free space on the models drive must be at least the bytes still to
  fetch plus 200 MB; otherwise it fails with "Not enough free space: <model> needs <n> GB more."
- R16. One download per model at a time: a second start for a running model starts nothing.
  `cancel(model)` aborts and keeps the `.part`, so the next start resumes.
- R17. State goes out through `onChange` as `ModelDownloadState`:
  `{ model, status: "downloading", receivedBytes, totalBytes } | { model, status: "verifying" } |
  { model, status: "done" } | { model, status: "failed", message } | { model, status: "cancelled" }`.
  `downloading` updates are throttled to at most 4 per second. A network error fails with
  "Couldn't download <model>: <reason>. Check your internet connection and try again; it continues
  where it stopped."
- R18. Downloads run in main: streaming network I/O and hashing chunk by chunk never block the
  event loop for long. The job worker is for media work only.

**Ollama detection** (`detectOllama(baseUrl, { fetch, signal })` in `ai/ollama.ts`)

- R19. `GET <baseUrl>/api/tags` with a 3 s timeout. `{ running: true, models: string[] }` from the
  answer parsed with Zod, or `{ running: false, models: [] }` on any error or invalid answer.

**IPC (SPEC-130)**

| Channel | Request | Response |
|---|---|---|
| `model:download` | `{ model }` | `Result` (started; progress comes by push) |
| `model:cancel-download` | `{ model }` | `Result` |
| `model:downloads` | — | `ModelDownloadState[]` (the latest state per model this run) |
| `ollama:detect` | `{ baseUrl? }` (default `http://localhost:11434`) | `{ running: boolean; models: string[] }` |
| push `model:download-changed` | | `ModelDownloadState` |

When a download is done the renderer refreshes `settings:get`, which re-reads the models folder.

**Settings**: `AppSettings` gains `onboarding?: { completedAt: string; languages: LanguageCode[] }`
(optional, so rows stored by M3 still parse); `SettingsPatch` accepts it.

**Onboarding (renderer)**

- R20. Shown instead of the projects page while `settings.onboarding` is missing. Every step has
  **Back**, **Next** and **Skip setup**; skipping or finishing saves `onboarding` and opens the
  projects page. Settings › About has **Run setup again**.
- R21. Steps:
  1. *Your PC*: the detected profile, GPUs, RAM, threads and reasons (R8/R9).
  2. *Languages*: multi-select bn/en/hi (native names, `lang` set), pre-selected `lastLanguage` or
     English; at least one.
  3. *Transcription*: one row per distinct recommended model of the chosen languages (registry
     `recommendedWhisperModel`), with its size and "Installed" or a **Download** button with
     progress, cancel and the error. On the lite profile a model over 1 GB also says "This PC has
     no strong GPU, so this model is slow here. A cloud transcription provider (Settings ›
     Transcription) is faster."
  4. *AI for finding clips*: runs `ollama:detect`. Running → its models to pick from (the profile's
     model pre-selected when installed, else the first); **Use this model** adds an Ollama provider
     (`contextTokens` 8192), makes it active, and offers **Test connection** with the report. Not
     running, or no models → how to install (`https://ollama.com/download`) and the command
     `ollama pull <profile model>`, **Check again**, and **Use a cloud provider instead**, which
     finishes setup and opens Settings › AI for finding clips. An active provider that already
     exists is shown as set up.
  5. *Done*: a short summary and **Start making clips**.
- R22. Provisional Ollama model per profile until SPEC-180: lite `qwen3:4b`, balanced `qwen3:8b`,
  power `gemma3:12b` (`RECOMMENDED_OLLAMA_MODEL`).
- R23. Settings › Transcription: a missing local model gets the same **Download** control under
  "Put ggml-`<model>`.bin in `<modelsDir>`".

### Acceptance criteria (M5)

- [x] A fresh download writes `.part`, verifies, renames; progress is throttled
      (`download.test.ts`, fake fetch).
- [x] Resume: a `.part` sends `Range` and a `206` is appended; a `200` restarts; an oversized
      `.part` restarts.
- [x] A wrong hash or size deletes the `.part`, fails with the damaged message, leaves no final file.
- [x] Not enough free space fails before any request.
- [x] Cancel keeps the `.part`; a second start of a running model starts nothing.
- [x] A network error's message says it continues where it stopped.
- [x] `detectOllama`: models from a valid answer; `running: false` on a refused connection, an
      invalid answer and a timeout (`ollama.test.ts`).
- [x] Rows without `onboarding` still parse; a patch saves `onboarding`.
- [x] Every new channel is in `channels.ts`, `ipcSchemas.ts` and `ipc.ts` (typecheck enforces it).
- [x] The catalog's SHA-256 matches a model file already on the build PC.
- [x] Manual: the built app shows onboarding on a fresh profile, downloads a model with progress,
      detects Ollama (or its absence), and doesn't show onboarding again.

### Implementation notes (M5)

- Main: `models/download.ts` (R12–R17; `pipeline` from `Readable.fromWeb(response.body)` through a
  hashing/progress `Transform` into the `.part`), `ai/ollama.ts` (R19), wired in `index.ts` with
  the global `fetch` and `statfs` for free space. `models/` is added to the no-Electron guard test.
  No new dependencies.
- `settings:update` takes `onboarding: null` to clear it (**Run setup again**), the same way
  `projectsRoot: null` resets the folder.
- `model:download` returns as soon as the download starts; the renderer mirrors
  `model:download-changed` in `store/modelsStore.ts` (loaded with `model:downloads` in `useSync`)
  and refreshes `settings:get` when one is done.
- Renderer: `pages/onboarding/OnboardingPage.tsx` (rendered by `App` instead of the shell while
  `settings.onboarding` is missing), `pages/onboarding/plan.ts` (pure: models per language, the lite
  warning, the preferred Ollama model; tested with bn/en/hi), `components/ModelDownload.tsx` (also
  in Settings › Transcription). Language checkboxes use a functional state update: two quick
  clicks in the same tick used to overwrite each other (found in the app check).
- In dev the models folder is `resources/models` (packaged: `<userData>/models`).
- Checked 2026-11-29: SHA-256 of the local `ggml-base.bin` and `ggml-small.bin` match the catalog.
  A real download of `base` from Hugging Face with the downloader, cancelled at 40 MB and started
  again, resumed with `Range` and verified. Built app over CDP with a fresh `--user-data-dir`:
  onboarding showed, Lite profile with reasons, all three languages → `small` (en) and
  `large-v3-turbo` (bn, hi) both "Installed" with the lite warning on turbo, Ollama detected with
  its models, **Use this model** set it active, Done summary correct, a reload went to Projects,
  **Run setup again** brought setup back. Test connection was not run in the wizard (slow on CPU;
  same component as Settings, already checked in M3).

## Moving the projects folder (added 2026-11-30, owner's request)

The owner wants to keep projects on another drive. Changing the folder used to affect only new
projects, so existing ones stayed behind.

- R20. Settings › Output shows a **Move my existing projects there too** checkbox (on by default)
  while a new projects folder is picked. On Save, the folder is saved first, then
  `project:move-all { root }` moves the projects.
- R21. `project:move-all` moves every project folder that isn't already directly in `root` to
  `root/<folder name>` and updates its row's `dir`. Same drive: rename. Another drive: copy, then
  delete the old folder only after the row is updated, so a failure never loses a project.
- R22. Nothing moves while any job is queued or running (`Result` error). A project whose folder is
  missing, or whose target name is already taken, is skipped and named in `failed`; the rest still
  move. The response is `Result<{ moved: number; failed: string[] }>`.
- R23. Moving never touches the source video outside the project (a linked source keeps its path).

### Acceptance (moving)

- [x] Projects outside `root` move there, their rows point at the new folder and `detail` still
  reads them; projects already in `root` are left alone.
- [x] An active job refuses the move and moves nothing.
- [x] A taken target name or a missing folder is reported in `failed`; the others still move.

### Implementation notes (moving)

- `projects/move.ts` (`moveFolder`: `rename`, falling back to `cp` + `rm` on `EXDEV`), used by
  `ProjectService.moveAll`. The active-job check reuses `hasActiveJob` per project. No new dependencies.

## Open questions

- Which local LLMs to recommend per profile and language (from SPEC-180 results).
- VRAM for AMD/Intel GPUs: DXGI needs native code; revisit if the Lite profile is wrong too often.
