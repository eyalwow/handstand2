# MOVALYT redesign: scope, coordination and open decisions

Branch `design/movalyt-redesign`, based on `feat/movalyt-athlete-completion` (`5fe08bc`). Status on 7 December 2026: design exploration only. No application code has changed. Nothing is merged or deployed.

## Owner direction

- A complete calisthenics training system, not only a performance analyzer.
- AI analysis focuses on Handstand, Planche and Front Lever.
- Consistent, high quality illustrations and animation.
- The app shell, navigation and design language may be redesigned.
- Needed: skill progressions, onboarding that changes the plan, automatic workout player, progress and achievements.
- Choose one of 2–3 design directions before building.

## Coordination with parallel work (Codex and the video archive)

Checked on 7 December 2026. `perf/local-video-processing` (`9501400`) sits directly on `5fe08bc` and adds `local-video/`, `AGENTS.md` and a `CLAUDE.md` section.

The redesign does **not** edit these. `local-video/app-engines.mjs` imports them and hashes them into its engine version:

`vercel-app/analysis-catalog.js`, `analysis-registry.js`, `analysis-pipeline.js`, `front-lever-analysis.js`, `handstand-measurement.js`, `handstand-temporal.js`, `handstand-entry.js`, `handstand-fall.js`, `handstand-score-policy.js`.

Also off limits: `local-video/`, `AGENTS.md`, `CLAUDE.md`, model and library versions, thresholds, score formulas, existing storage keys and exercise IDs, native origins.

New shell code consumes the engines through their current exports.

### Needed from the engine owner

1. **Planche has no analysis engine.** The UI must show it as unavailable until one exists and is validated.
2. Front Lever analysis is experimental; keep that label.
3. The audit found feedback about an ascent that never happened (Coach demo, still-image clip). Reproduce on real clips before any "verified by video" badge ships.
4. Verified stage gates need an agreed result contract: skill, variation, measured seconds or null, capture validity, engine version.

## Information architecture (all directions)

Tabs: Today, Training (library, plans, builder), Capture, Skills (paths), Progress. Profile lives in the header.

## Design directions

Canvas: private artifact "MOVALYT כיווני עיצוב". A "The Line" (dark, alignment line), B "Studio" (light, calm), C "Park" (cobalt, poster type). Stage names, numbers and awards there are sample data. Progression gates need a qualified coach.

## Animation technology

Prototype in `design/rig-poc/`: the CC0-based athlete from `feat/movalyt-blender-rig-pilot`, posed from data in three.js. Measured on one Windows 11 laptop with Intel graphics:

| Option | Result |
| --- | --- |
| Real-time 3D | GLB 3,989 KB (1,963 KB gzip), plus three.js; frame median 3.5 ms, p95 5.2 ms; Playwright WebKit renders without errors |
| Pre-rendered from the same rig | still about 10–20 KB WebP; 2 s 640×400 loop: MP4 38 KB, alpha WebM 114 KB; animated WebP about 160–210 KB at 560×350 |
| Real athlete video | not tested, no cleared footage |
| 2D vector, licensed libraries, Rive/Lottie | not prototyped; stick figures conflict with `docs/FITNESS_ANIMATION_DESIGN.md` |

Recommendation: one source (rig plus pose data), ship pre-rendered assets, keep real-time 3D for a later attempt-versus-target view.

Not yet met from `FITNESS_ANIMATION_DESIGN.md`: coach approval of technique and anatomy, the seven-exercise pilot gate, restrained muscle emphasis, physical device checks, a byte budget. Not tested: iPhone, Android, battery.

## Build order after a direction is chosen

1. Design tokens and the new shell, beside the current pages (current pages stay reachable).
2. Workout player on the existing workout store: hold timer, rest, sound, vibration, wake lock, auto-advance.
3. Handstand path with self-reported gates; then Front Lever and Planche paths.
4. Onboarding that generates the weekly plan.
5. Progress and achievements from recorded data only.
6. Video-verified gates once the engine owner confirms the contract.
