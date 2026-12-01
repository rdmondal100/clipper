# ADR-0013: Free core + Pro licence (annual/lifetime), offline-tolerant; signed auto-updates

Status: Proposed (provider and prices open)
Date: 2026-12-01

## Context

The owner chose: free core with unlimited local clipping and no watermark; Pro sold as annual and
lifetime licences with regional prices; reliability and basic usability never paywalled. The app
is local-first and must work offline. Auto-update was deferred in SPEC-170.

## Decision

- **Free**: full pipeline, core editor (cuts, captions studio, text, logo, music, manual crop),
  single-clip export, all reliability features.
- **Pro**: batch apply, brand kits beyond one, templates, campaigns + compliance checker, bulk
  post kit and export queue, advanced export settings, (v1.1) direct publishing.
- Licence keys from a merchant-of-record provider with a licence-key API (handles tax/VAT;
  candidates to compare in SPEC-320). Activation stores a signed token; the app re-validates
  online at most weekly and keeps Pro working for 30 days offline.
- Feature gates are checked in main and exposed as `entitlements` over IPC; the renderer only
  hides/explains, it never decides.
- Auto-update with `electron-updater` on signed installers (SPEC-310).

## Consequences

- Code-signing certificate and payment provider fees are paid spend: owner approval required
  before purchase.
- No telemetry is needed for licensing; activation sends only the key and a random install id.
- Prices are set after the M6 creator beta, not in this ADR.
