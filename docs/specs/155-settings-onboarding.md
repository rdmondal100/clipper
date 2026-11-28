# SPEC-155: Settings, hardware profiles and onboarding

| | |
|---|---|
| **Status** | Done (M3 part); M5 part (onboarding, model downloads) Draft |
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
  3. *Output*: default platforms, number of clips, length range, projects folder (folder picker).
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

## Onboarding (M5, Draft)

Hardware check → recommended profile → choose languages you create in (bn/en/hi, multi-select) →
download the recommended Whisper model (resumable, checksum verified) → detect Ollama
(`GET <baseUrl>/api/tags`); if missing, explain and offer the cloud option → test connection →
done.

## Open questions

- Which local LLMs to recommend per profile and language (from SPEC-180 results).
- Model download source and checksums (official whisper.cpp model files; record URLs + SHA-256).
- VRAM for AMD/Intel GPUs: DXGI needs native code; revisit if the Lite profile is wrong too often.
