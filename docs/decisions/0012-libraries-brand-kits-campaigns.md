# ADR-0012: Brand kits, templates, campaigns and assets live in a library outside projects

Status: Proposed
Date: 2026-12-01

## Context

Freelance clippers (the v1 buyer) apply the same look and the same campaign rules to dozens of
clips across many projects. Copying settings into every edit document makes "change the brand
logo everywhere" impossible and bloats files.

## Decision

- A **library** shared by all projects: brand kits, caption presets, templates, campaigns, fonts
  and asset files (logos, images, music, SFX).
- Metadata in SQLite (new tables, ADR-0008 `node:sqlite`), parsed with Zod on read. Files in
  `<projects root>/_library/assets/<sha256>.<ext>` (content-addressed, never inside appData,
  SPEC-010).
- Edit documents reference library items by id plus local overrides. Rendering resolves them into
  the render plan; the resolved values are part of the clip's stage hash, so changing a brand kit
  marks its clips stale rather than silently changing finished exports.
- A missing asset (file deleted) is reported per clip with a "relink" action; rendering refuses
  rather than rendering without it.

## Consequences

- Moving the projects folder (SPEC-010 move) must move `_library` too.
- Project export/backup (P2) must collect referenced assets.
- The pipeline still never imports Electron: main passes the library reader in, like other deps.
