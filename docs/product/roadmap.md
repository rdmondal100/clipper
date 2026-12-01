# Roadmap

Build in this order. Each milestone ends with something you can run and judge. Don't start a
milestone until the previous one's exit check passes.

## M0 — Foundation

The repo builds, the app opens an empty window, the CLI runs a no-op pipeline, and the guard rails
exist.

| Spec | Part |
|---|---|
| SPEC-002 | Dependencies, scripts, empty window, guard test |
| SPEC-001 | Language registry + script detection (`src/shared/languages.ts`) |
| SPEC-010 | Project folder layout and cache manifest |
| SPEC-020 | `Stage` type and runner with caching/resume |
| SPEC-160 | CLI skeleton that runs the runner with zero stages |
| SPEC-170 | `npm run check:bins` (M0 part only) |

**Exit check:** `npm run typecheck && npm test` pass; `npm run dev` opens a window;
`npm run clip -- fixtures/en/monologue.mp4 --lang en` creates a project folder with a manifest.

## M1 — CLI vertical slice (all three languages)

From the terminal: a video in, captioned 9:16 clips out. Center crop, simple captions.

| Spec | Part |
|---|---|
| SPEC-030 | Ingest |
| SPEC-040 | Transcribe (whisper.cpp local + one cloud provider) |
| SPEC-050 | Segment |
| SPEC-110 | AI providers (Ollama, OpenAI-compatible, Anthropic, Gemini) |
| SPEC-060 | Highlights |
| SPEC-070 | Snap |
| SPEC-090 | Captions (M1 part: static line captions) |
| SPEC-100 | Render (center crop, one preset) |

**Exit check:** the bn, en and hi fixtures each produce at least 3 clips you would post, with
correct-looking captions.

> **Order change (2026-11-28, owner's decision):** M3 (desktop app) is built next, before the M1
> exit check, M1.5 and M2. The M1 pipeline is complete, but there are no fixture videos or LLM on
> the build PC yet; the owner wants to test the pipeline through the app (pick a video, enter API
> keys) instead of the CLI. The M1 exit check, M1.5 and M2 follow in their original order after
> M3. M3's settings use provisional default models until SPEC-180 decides them.

> **Ownership change (2026-11-29, owner's decision):** the owner handed the whole project to the AI
> agent: it writes and approves specs (Draft → Ready), makes the decisions (ADRs), sources the
> fixtures and runs the exit checks. Where a check truly needs people (native-speaker ratings,
> creators in M6), the agent uses the best substitute it can run (e.g. an LLM judge plus its own
> review) and labels the result as a substitute in the spec. Real human checks can replace
> them later without code changes. Fixtures come from openly licensed speech (Google FLEURS,
> CC-BY-4.0) and generated media, recorded in `fixtures/README.md`. The build PC is CPU-only
> (i5-13600K, 32 GB RAM, no dedicated GPU), so local models are sized for that.

## M1.5 — Language quality gate (go / no-go)

| Spec | Part |
|---|---|
| SPEC-180 | Measure transcription + clip quality per language and per model; pick defaults |

**Exit check:** a filled-in results table in SPEC-180 and a decision ADR on default models per
language. If local Bangla or Hindi quality is too low, the default for that language becomes
cloud transcription, and the UI says so.

## M2 — Clip quality

| Spec | Part |
|---|---|
| SPEC-080 | Face-tracked reframe, fit-with-blur, split layout |
| SPEC-090 | Word-by-word highlighted captions, style presets |
| SPEC-070 | Scene-cut and silence nudging polish |
| SPEC-085 | Gaming live stream: face reaction placement (top / bottom / corner / none), marked webcam box (added 2026-11-30) |

**Exit check:** side by side with the M1 output, M2 clips look clearly better on all fixtures.

## M3 — Desktop app

| Spec | Part |
|---|---|
| SPEC-120 | Job queue in SQLite, worker in `utilityProcess`, resume after crash |
| SPEC-130 | IPC contract for projects, jobs, clips, settings |
| SPEC-140 | Projects list, new project, job progress |
| SPEC-155 | Settings: providers, test connection, hardware profile |

**Exit check:** someone who never used the CLI can make clips from a 1-hour video in the app.

## M4 — Review editor

| Spec | Part |
|---|---|
| SPEC-150 | Clip list, player, word-snapped trim, caption editing, re-render one clip, export |

## M5 — Ship

| Spec | Part |
|---|---|
| SPEC-170 | Installer, bundled binaries and fonts, licenses, auto-update |
| SPEC-155 | Onboarding: hardware check, model downloads |
| SPEC-190 | URL import with rights confirmation (Done, except the owner's manual check) |
| SPEC-200 | Live clips while rendering, guaranteed clip count, user timestamps (Done) |

**Exit check:** a clean Windows PC installs the app and makes clips with no manual setup.

## M6 — Validate with creators

Not a spec yet. 15+ creators (5 per language) use it for 4 weeks. Measure the post rate per
language, ask about price, decide on pricing and on a Bangla/Hindi UI.

## M7 — Studio (proposed 2026-12-01, awaiting owner approval)

Turns the review editor into a short-form editing studio so clips leave the app ready to post.
Decisions and research: `product/studio-decisions.md`, ADR-0010 to ADR-0013. All specs below are
`Draft`; none is `Ready` until the owner approves.

v1 buyer: freelance clippers (volume, speed, batch, campaign rules).

| Spec | Part |
|---|---|
| SPEC-205 | Preview parity spike (go/no-go for ADR-0011) |
| SPEC-210 | Edit document v2, undo/redo, autosave, recovery |
| SPEC-220 | Render plan + filter_complex render |
| SPEC-225 | Preview engine + exact frame |
| SPEC-230 | Timeline editor + silence removal |
| SPEC-240 | Caption studio |
| SPEC-250 | Text, hooks and graphics layers |
| SPEC-260 | Audio tracks, music, ducking |
| SPEC-265 | Manual crop and zoom override |
| SPEC-270 | Brand kits, templates, batch apply |
| SPEC-280 | Campaigns, compliance checker, bulk review |
| SPEC-290 | Post kit + export queue (+ 1:1, 4:5, 16:9) |
| SPEC-300 | Performance and reliability hardening |
| SPEC-310 | Auto-update + signed installer |
| SPEC-320 | Licensing, free and Pro |

**Exit check:** a clipper takes a 1-hour video to 20 posted-ready clips with a brand kit and a
campaign, without leaving the app, on an 8 GB PC; preview matches export (parity tests) in bn/en/hi.

After M7 (v1.1+): YouTube upload/scheduling, SFX, B-roll track, filler-word removal, emoji
captions, natural-language clip search, client workspaces. Later: dubbing module, TikTok/Meta
posting.
