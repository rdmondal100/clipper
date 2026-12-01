# Decisions (ADRs)

Short records of choices we don't want to re-argue. To change one, add a new ADR that
supersedes it; don't edit the old one's decision.

| ADR | Decision | Status |
|---|---|---|
| [0001](0001-electron-same-layout-as-workpulse.md) | Electron + electron-vite, same layout as the WorkPulse agent | Accepted |
| [0002](0002-pipeline-never-imports-electron.md) | The pipeline never imports Electron | Accepted |
| [0003](0003-llm-returns-segment-ids.md) | The LLM returns segment IDs, never timestamps | Accepted |
| [0004](0004-three-languages.md) | Three languages (bn, en, hi), one per project | Accepted |
| [0005](0005-files-plus-sqlite.md) | Project folders + SQLite, no server | Accepted (library amended by 0008) |
| [0006](0006-ffmpeg-licensing.md) | FFmpeg build and licence: LGPL build, hardware encoders + OpenH264 | Accepted |
| 0007 | Default models per language | To be written in M1.5 (SPEC-180) |
| [0008](0008-node-sqlite.md) | Built-in node:sqlite instead of better-sqlite3 + Drizzle | Accepted |
| [0009](0009-face-detection-onnx-yunet.md) | Face detection with YuNet on onnxruntime-node, inside the pipeline | Accepted |
| [0010](0010-edit-document-v2.md) | Edit document v2: tracks, time map, history in main | Accepted |
| [0011](0011-render-plan-and-preview-parity.md) | One render plan drives FFmpeg render and editor preview (libass-wasm) | Proposed |
| [0012](0012-libraries-brand-kits-campaigns.md) | Library for brand kits, templates, campaigns, assets | Proposed |
| [0013](0013-licensing-and-updates.md) | Free core + Pro licence, offline-tolerant; signed auto-updates | Proposed |

Template:

```md
# ADR-NNNN: Title
Status: Proposed | Accepted | Superseded by ADR-XXXX
Date: YYYY-MM-DD

## Context
## Decision
## Consequences
```
