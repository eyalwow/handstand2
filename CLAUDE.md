# Claude Code working instructions

## Read before editing

Read README.md, docs/CURRENT_STATUS.md, docs/ARCHITECTURE.md, docs/ANALYSIS_ENGINE.md and docs/PROJECT_CLEANUP.md. Verify `git status`, current branch and remote PR heads; saved status is a snapshot, not live truth. Preserve other people's edits.

## Products and source of truth

- `index.html`: original standalone Handstand Lab, inline analyzer.
- `preview/index.html` + `preview/ai-feedback.js`: separate Handstand Coach demo. Changes here do not automatically change MOVALYT.
- `vercel-app/`: current MOVALYT athlete, training and workout source.
- `mobile/`: packages the athlete module graph from vercel-app; generated www is never source. Training/workout pages and server functions are excluded.
- Current baseline includes #43 UX and #44–#47 reliability changes. #48 is a divergent redesign from main. Do not substitute it or resurrect rejected designs without an explicit task.

## Git workflow

Use a separate task branch. This cleanup PR is stacked on `fix/movalyt-feedback-evidence` (#47), not main. Review only the cleanup delta against that base. Do not merge, force-push, rebase shared stacks, close/delete PRs/branches, deploy or change Vercel settings without explicit authorization. Create Draft PRs with actual validation results and name the dependency/base. Before pushing, inspect staged files, secrets and private-data risk.

For UI work also read DESIGN.md and docs/FITNESS_UPGRADE.md; the fitness layer preserves the frozen engine and native athlete-only boundary.

## Engineering rules

Prefer the smallest behavior-preserving change. Do not refactor architecture, rename storage/exercise IDs, consolidate apparently similar engines or delete historical tests/assets solely to reduce file count. A file absent from the main page can still be used by another entrypoint, dynamic module, build adapter, browser harness or historical evidence. Preserve DOM IDs used by harnesses. Keep raw metrics, timing, score policy, display smoothing and coaching separate.

Do not change model/library versions, thresholds, score formulas, phase definitions, capture gates, consent policy, storage schemas, native origins or permission scope without explicit task authorization and relevant regression coverage. Missing evidence is null/unknown, never a zero grade. Pose visibility is not probability of accuracy. User capture answers are declarations, not automatic verification.

## Required verification

For application changes: run `node --test tests/*.test.*`, syntax checks for changed JS and `git diff --check`. For packaging/module graph changes: also `cd mobile && npm ci --ignore-scripts --no-fund --no-audit && npm run build && npm test`. Root tests have no install step. Read both workflow files for CI's actual checks; do not claim Python py_compile is browser coverage.

For flow/UI changes: interact with affected screens, check console/network, test 320/390/1440px, reduced motion and keyboard; run WebKit when available. For engine changes: paired baseline/candidate runs on identical authorized clips, source timestamps, all candidate runs and diagnostics; compare timing, geometry, abstentions and recommendations. Synthetic fixtures test logic/integration, not human accuracy. Run relevant training/workout and Coach regressions even when focusing on athlete UI.

Do not assert pass without running. Record environment/tool versions, failures, skips and physical-device gaps. Do not run stale browser harnesses blindly: inspect selectors, cache paths, output paths and network behavior first.

## Privacy and external services

No private clips, frames, landmarks, per-person diagnostic reports, keys or identifying filenames in Git, screenshots, issues or PR bodies. Use authorized local data outside the checkout. Do not inspect unrelated private files. No raw-video upload or saving video without explicit consent; report storage and media consent are distinct. Do not enable MOVALYT cloud feedback, introduce paid services or call older demo Gemini integrations during routine tests. `.gitignore` is a guardrail, not a privacy system; inspect staged content.

## iOS and Android

Preserve `capacitor://localhost` (iOS), `https://localhost` (Android), app ID, local-only CSP and model checksum. Do not add server.url, broad storage permissions, mixed content or credentials. Validate codec/HEVC, portrait metadata, media timestamps, Worker/main fallback, background/resume, memory and picker behavior on real devices before claiming support. Desktop Chromium packaging tests do not certify WKWebView or Android WebView. Signing, store publication and paid native services require separate authorization.

## Handoff

Explain what changed, why, tests actually run and remaining limits. Keep current docs updated; preserve historical reports as dated evidence. If a deletion cannot be proven safe, retain it and add a concrete investigation note.

## Owner and collaboration context

The owner develops MOVALYT (calisthenics training, progress tracking and video technique analysis; key skills Handstand, Planche, Front Lever) with both OpenAI Codex and Claude Code in parallel. Never overwrite Codex work: start from the commit the owner names, commit the inherited state unchanged first, then layer changes. Communicate in Hebrew unless asked otherwise. Main dev machine: Windows 11, Intel Core 5 120U (2P+8E cores, 12 threads), Intel integrated GPU, 16 GB RAM (often 13+ GB used by other apps), Python 3.12.10, FFmpeg 9.1 (gyan full build), Node 24.

## Local video archive tool (`local-video/`)

Separate desktop tool for building a validated clip archive; not part of the shipped app. Entry: `local-video/MOVALYT.cmd` -> `launcher.py` (Tk) -> `server.py serve` (Flask/waitress on 127.0.0.1:8765). Runtime venv lives in `%LOCALAPPDATA%\MOVALYT\Runtime`, archive in `%LOCALAPPDATA%\MOVALYT\VideoLibrary` (sources, poses, motion, clips, SQLite). Never commit anything from the archive.

- Pipeline per job (`processing.py`): pose checkpoints per 60 s chunk (MediaPipe Pose Landmarker Full, CPU, fresh model per chunk) + 4 fps grayscale motion chunks -> `recognition.Scanner` (tracking, rules, attempts) -> `collection` proposals -> optional OpenVINO action hints -> clip export (`media.cut`).
- Since branch `perf/local-video-processing`: chunks run in parallel `chunk_worker.py` processes managed by `parallel.ChunkPool` (memory-aware, below-normal priority, tree-kill on pause). Chunk independence makes accurate-mode output identical to the serial pipeline; keep it that way (do not carry landmarker state across chunks).
- Modes (`--mode` / launcher): `accurate` = every frame at `--fps` (pose_key identical to pre-mode archives); `balanced`/`fast` = low-rate survey + full rate only around `recognition.candidate` frames. A mode is part of the job config and pose_key; `--workers` is not and must never change results.
- Profiling facts (Dec 2026): MediaPipe CPU is the bottleneck at ~22 ms/frame without people and ~48 ms with one athlete, single core per landmarker; 640 vs 480 input makes no difference; FFmpeg CPU decode of 720p (H.264/AV1/VP9) is 7-20x real time and D3D11VA/QSV hwaccel decode is slower here because of frame download. MediaPipe Python has no GPU delegate on Windows.
- TLS: downloads go through `secure_net.py` (truststore/OS store, then certifi; `MOVALYT_CA_BUNDLE` for inspecting proxies). Never disable verification. The OpenVINO model host chains to Sectigo R46, which plain Python OpenSSL on this machine does not trust.
- Benchmarks: `local-video/bench.py run|compare` (black-box, throw-away archive). Compare candidates against an accurate baseline run on identical files; label that as agreement, not human accuracy. Results and archives stay outside Git.
- Tests: `PYTHONPATH=local-video <runtime python> -m unittest discover -s local-video/tests`. Changing `recognition.SCANNER` pauses every queued job in existing archives; only bump it with a deliberate rescan plan.
