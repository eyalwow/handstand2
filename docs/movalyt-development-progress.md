# MOVALYT product development progress

**Branch:** `feat/movalyt-athlete-completion`  
**Pull request:** [#51](https://github.com/eyalwow/handstand2/pull/51), open draft stacked on #50. No changes have been merged into `main`.

## Completed batches

- **Custom workout creation** — athletes can choose and order up to eight supported exercises, name the session, and start it in the existing resumable workout flow. Exercises retain existing plan prescriptions when available; other supported exercises receive unit-aware defaults. The builder is gated while an active or unreadable saved workout exists. Regression coverage exercises both the builder and workout page.
- **Custom workout search** — the workout builder now filters executable choices by Hebrew name, equipment, or English aliases. Filtering preserves selected exercises and their execution order, so athletes can find a movement without rebuilding their selection.
- **Custom workout reordering** — selected exercises have keyboard accessible move-up/move-down controls. Adjustments update the execution order before the workout starts, without unchecking and re-adding exercises.
- **Weekly activity view** — training history now shows a seven-day, local-calendar chart with per-day saved-workout counts and accessible date/count labels. The existing “last seven days” total now uses the same calendar window.
- **Coach report export** — coaches and athletes can download a text-only result summary with measured scores, duration, and local drill recommendations. It excludes video and images, marks unmeasured stability accurately, and deduplicates repeated recommendations.
- **Skill progression content** — the exercise catalog now includes step-by-step planche and Front Lever variations, suggested progressions for handstands, and accessible previous/next movement links. All pathway exercises are executable in custom workouts with short, unit-aware starter targets. Unsupported illustrations are identified accurately rather than implied to be broken.
- **Per-exercise progress** — athletes can see the measured value from their newest saved workout and their highest recorded set value for each exercise, with measurement units and count of workouts containing data. The view ignores unmeasured exercises and records claiming values for zero completed sets; no improvement score is inferred.
- **Coach project root** — Vercel's `handstand-coach-demo` project now builds the repository's existing `preview/` app instead of missing `coach-app/`. Its ignored-build command now also allows this PR branch while preserving `main` and `feat/handstand-coach-demo`. Preview deployment `dpl_4k9f928VXqWuVLPC2XDtAt32Rx2i` reached `READY` for commit `0cf878d`; the coach HTML and `coach-report.js` both returned HTTP 200. Existing domains and SSO protection remain intact. This was a Preview deployment; no Production deployment was started.

## Verification

- `node --test tests/*.test.*`: 171/171 passed after adding custom-builder search. `tests/workout.test.mjs` passed 32/32 with search, ordering, and latest-versus-highest measurement coverage.
- From `mobile/`, `npm run build` packaged 52 athlete modules and local MediaPipe assets, and `npm test` passed 5/5 native packaging checks. Use a writable `/tmp` npm cache in this sandbox.
- `tests/workout.test.mjs` covers custom workout building, unit-aware doses, execution, history, recovery, and progression navigation; `tests/exercise-library.test.mjs` validates catalog steps, pathway order, and workout availability; `tests/coach.test.mjs` covers report content, no-video export, deduplication, and unmeasured stability.
- `node --check` passed for the modified workout and training modules; `git diff --check` passed.
- `Validate handstand coach` passed on `0cf878d`; the native preparation workflow's package check also passed. Android build and the iPhone simulator job were still running when last checked. The iPhone job launches in a simulator and does not verify a physical iPhone.

## Prioritized remaining work

1. Finish checking the native preparation workflow for the current PR head.
2. Continue reviewing the remaining coach and athlete flows for additional product gaps.
3. Perform physical-iPhone checks after someone can install the iOS build on a device; simulator/browser results are not a substitute.

## Blockers and review

- Physical iPhone camera, offline, restart, and safe-area verification needs a real device and a signed install. Do not claim it was completed from simulator checks.
- No human review is required for the completed product changes. The coach root correction is an external project setting; a Preview build is still needed because automatic deployments were skipped before build.
