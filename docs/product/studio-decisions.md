# Clipper Studio — product decisions (proposed 2026-12-01)

## Context
Clipper turns long videos into captioned 9:16 clips, but its editor (SPEC-150) only trims, edits caption
words, picks 1 of 3 styles and a layout. The owner wants a production-ready clipping **studio**: users
finish clips inside Clipper (no CapCut) and they leave ready to post. This doc records the decisions made
together (D1–D6), the research behind them, and a proposed roadmap. Approving it means: next I draft
ADRs + SPECs for review. **No code, no commits** until those are approved, and I ask about a higher
model/effort before engineering starts.

## Decisions taken with the owner
| # | Decision |
|---|---|
| D1 | v1 buyer: **freelance clippers** (Whop/rewards, freelancers): volume, speed, batch, campaign rules |
| D2 | Preview = export: **one `renderPlan()` drives the FFmpeg graph and the canvas preview; libass-wasm draws captions/text in preview; "exact frame" FFmpeg still** |
| D3 | **Clip-centric layered editor**: main track cut from one source + caption, text, image/logo, B-roll, music, SFX tracks |
| D4 | v1 = **export + post kit**; YouTube upload v1.1; TikTok/Meta after their app reviews |
| D5 | **Free core + Pro annual/lifetime**, regional prices, offline licence with grace period; reliability never gated; no watermark on free |
| D6 | Dubbing = **later optional module**; audio model leaves room for a voice track; no v1 work |

## Positioning
"The clipping studio that runs on your PC: unlimited clips with no credits, an editor built for
short-form, batch + campaign tools for people who post at volume, and Bangla/Hindi/English captions
that render correctly."

Evidence (secondary sources unless noted; re-check before launch copy):
- Credit pain: OpusClip bills 1 credit per **source minute**; Pro $29/mo or ~$19/mo annual (Oct 2026), credits expire/roll 2 months; billing/renewal complaints on G2/Trustpilot.
- Editor pain: reviewers call cloud clipper editors clunky; want more caption control.
- CapCut moved auto captions behind Pro (official help pages show region-varying desktop prices).
- Descript ~$16–35/mo with media-hour caps. Local clippers exist (LunarClip, Open Clipper, HotClip) but none demonstrates bn/hi quality.
- Clippers earn per view ($1–5 per 1k, Whop docs + vendor blogs) → throughput beats effects.

## Repository facts the plan builds on (verified)
- Keep: non-destructive `edits/<clipId>.json` + effective clip + per-clip stage hashing (`pipeline/project/edits.ts`); ASS caption engine with grapheme-safe retime (`captions/*`, `shared/retime`); reframe keyframes (`ReframeSchema`); job worker; encoder detection; 480p proxy; golden-image tests; no-electron rule.
- Must change: `render/ffmpegArgs.ts` (one input, one `-ss/-to` range, one `-vf`, audio = loudnorm only); `ClipPreview.tsx` (hand-written imitation of render → drift); `ClipEditsSchema` v1 (flat, no history); presets hard-coded `z.literal(1080/1920)`; 3 fixed caption styles.
- Risk: shipped software encoder is OpenH264 (ADR-0006) — quality/speed on PCs without NVENC/QSV/AMF must be measured.

## Feature priorities
**P0 — v1 (commercial release)**
- Edit document v2: tracks, edited-time↔source-time map, undo/redo, autosave, crash recovery, v1 migration.
- Render plan + `filter_complex` render (multi-segment cuts, overlays, audio mix, loudnorm last).
- Preview engine: canvas compositor from render plan + libass-wasm; exact-frame check; parity tests.
- Timeline: main-track split/delete/ripple/reorder, zoom, snapping, waveform, frame stepping; one-click silence removal.
- Caption studio: font (bundled bn/hi/en + user fonts), size, colours, stroke, shadow, box, position, active-word highlight, keyword emphasis, per-word edit, saved presets.
- Text & graphics: hook title, free text, logo/image/watermark, simple in/out animations.
- Audio: music track (user's own files), volume, fades, auto-ducking under speech.
- Manual crop override over auto-reframe (static + keyframes).
- Brand kits/templates + **batch apply to selected clips** (one undoable op).
- Campaigns: rules (CTA, watermark, min/max length, caption style, hashtags) + **compliance checker** + bulk approve/reject.
- Post kit: per-platform title/description/hashtags in native script, cover frame, copy buttons; export queue with naming, history, retry.
- Production: 8 GB RAM target, large/long/4K sources via proxy, auto-update + signed installer, licensing (free/Pro), onboarding.

**P1 — v1.x**: YouTube upload + scheduling; SFX track; punch-in zoom; progress bar/end card; B-roll overlay track; filler-word removal; aspect presets 1:1/4:5/16:9; emoji + more caption animations; natural-language clip search; explainable clip scores; client workspaces.

**P2**: speed/speed ramps, transitions library, basic colour adjust/filters, noise reduction (FFmpeg filters, local), caption translation, speaker-aware captions, project archive/import/export, version history.

**P3**: dubbing module, TikTok/Meta posting (external approvals), background removal/green screen, stabilization, AI thumbnails, asset marketplace, lip sync.

Not planned: general multi-source NLE, advanced colour grading, bundled commercial music library (licensing).

## Architecture (proposed ADRs)
- **ADR-0010 Edit document v2** — `schemaVersion: 2`: `main: Segment[]` (source ranges), `tracks` (captions w/ style ref + overrides, text, image, broll, audio), `reframeOverride`, `output`; shared pure `timeMap`; history kept by main (patch log, capped, persisted next to the edits for recovery); v1 files migrate on read.
- **ADR-0011 Render plan & preview parity** — pure `renderPlan(doc, reframe, preset)` in `shared/` → layer list; consumers: FFmpeg `filter_complex` builder (pipeline) and preview compositor (renderer). All text (captions, hooks, CTA) becomes ASS events so the same libass draws both sides. Parity test: FFmpeg frame vs preview screenshot, pixel-diff threshold, bn/en/hi.
- **ADR-0012 Libraries** — brand kits, templates, campaigns, fonts, assets in SQLite + an assets folder outside appData; clip docs reference them by id + overrides.
- **ADR-0013 Licensing & updates** — merchant-of-record licence keys (provider TBD after research), offline grace; electron-updater with signed builds (certificate cost needs owner approval).
- Dependencies to justify in specs: libass-wasm (JASSUB — licence + HarfBuzz build to verify; FFmpeg trac #10384 Bengali issue to check against our build).

## Proposed spec sequence (drafts only after approval)
0. **SPEC-205 Preview parity spike** (time-boxed): JASSUB + canvas compositor on bn/hi/en fixtures, measure fps on an 8 GB/iGPU machine. Go/no-go for ADR-0011.
1. SPEC-210 Edit document v2, undo/redo, autosave, recovery
2. SPEC-220 Render plan + filter_complex render (no UI change; old output byte-for-byte equivalent where possible)
3. SPEC-225 Preview engine + exact frame
4. SPEC-230 Timeline UI + silence removal
5. SPEC-240 Caption studio
6. SPEC-250 Text & graphics layers
7. SPEC-260 Audio tracks + ducking
8. SPEC-265 Manual crop override
9. SPEC-270 Brand kits/templates + batch apply
10. SPEC-280 Campaigns + compliance checker + bulk review
11. SPEC-290 Post kit + export queue
12. SPEC-300 Performance & reliability hardening
13. SPEC-310 Auto-update + signed installer (extends SPEC-170)
14. SPEC-320 Licensing free/Pro
Then v1.1: YouTube upload, P1 items.

## Testing requirements
Every spec: tests first, `npm run typecheck` + targeted vitest; bn/en/hi fixtures for text features; golden images for render changes; preview-parity test for anything visual; schema migration tests; Playwright `_electron` check of the editor at 1366×768; large-file (2 h, 4K) and crash-recovery tests in SPEC-300.

## Risks
Preview parity/perf on low-end PCs (spike first) · filter_complex complexity · OpenH264 quality without a GPU encoder · libass-wasm licence/shaping · scope creep for a solo dev · code-signing cost · YouTube API audit/quota · music copyright (users supply their own).

## Launch readiness
All P0 specs Done; parity tests pass bn/en/hi; 2 h source and 4K source edited and exported on an 8 GB machine; crash during edit loses ≤ last 2 s of edits; clean-PC install + auto-update verified; licence works offline; 5–10 clippers beta-test and post real clips; prices set from beta feedback.

Write ADR-0010…0013 and SPEC-205…320 as drafts (Status: Draft) plus a roadmap entry, for owner review. No commits, no code. Ask about model/effort before engineering.
## Sources (market research, Dec 2026; mostly secondary — re-check before launch copy)
- OpusClip pricing/credits: https://quso.ai/blog/opus-clip-pricing, https://www.usagepricing.com/blueprint/activity/opus-clip-2026-10-06-pro-annual-price-rise, https://help.opus.pro/docs/article/plans-and-credits
- OpusClip complaints: https://www.g2.com/products/opusclip, https://sozee.ai/resources/opus-clip-review, https://www.eesel.ai/blog/opusclip-reviews, https://www.producthunt.com/posts/967699
- Clipper comparisons: https://www.ssemble.com/blog/best-ai-clipping-tools-2026, https://www.castmagic.io/blog/opus-clip-alternatives
- CapCut pricing (official help): https://www.capcut.com/help/capcut-pro-prices, https://www.capcut.com/help/different-price-for-capcut-mobile-and-desktop
- Descript pricing: https://www.castmagic.io/blog/descript-pricing
- Whop Content Rewards: https://docs.whop.com/manage-your-business/growth-marketing/content-rewards, https://reap.video/blog/whop-clipping
- Local clippers: https://alternativeto.net/software/lunarclip/about/, https://github.com/GrepCut/OpenClipper
- YouTube API quota (official): https://developers.google.com/youtube/v3/determine_quota_cost
- libass/JASSUB: https://github.com/ThaUnknown/jassub, https://trac.ffmpeg.org/ticket/10384
