# MOVALYT product development progress

**Branch:** `feat/movalyt-athlete-completion`  
**Pull request:** [#51](https://github.com/eyalwow/handstand2/pull/51), open draft stacked on #50. No changes have been merged into `main`.

## Completed batches

- **Custom workout creation** — athletes can choose and order up to eight supported exercises, name the session, and start it in the existing resumable workout flow. Exercises retain existing plan prescriptions when available; other supported exercises receive unit-aware defaults. The builder is gated while an active or unreadable saved workout exists. Regression coverage exercises both the builder and workout page.
- **Weekly activity view** — training history now shows a seven-day, local-calendar chart with per-day saved-workout counts and accessible date/count labels. The existing “last seven days” total now uses the same calendar window.
- **Coach report export** — coaches and athletes can download a text-only result summary with measured scores, duration, and local drill recommendations. It excludes video and images, marks unmeasured stability accurately, and deduplicates repeated recommendations.
- **Skill progression content** — the exercise catalog now includes step-by-step planche and Front Lever variations, suggested progressions for handstands, and accessible previous/next movement links. All pathway exercises are executable in custom workouts with short, unit-aware starter targets. Unsupported illustrations are identified accurately rather than implied to be broken.
- **Per-exercise progress** — athletes can see the measured value from their newest saved workout and their highest recorded set value for each exercise, with measurement units and count of workouts containing data. The view ignores unmeasured exercises and records claiming values for zero completed sets; no improvement score is inferred.
- **Coach project root** — Vercel's `handstand-coach-demo` project was configured to use the repository's existing `preview/` app instead of missing `coach-app/`. Its ignored-build command previously allowed `main` and `feat/handstand-coach-demo`, so it canceled this PR's Preview. The current PR branch was added to the allowlist while preserving both existing branches. Project readback retained its three domains and SSO protection. The next Preview verifies the root setting; no Production deployment was started.

## Verification

- `node --test tests/*.test.*`: 170/170 passed after the per-exercise progress addition. The latest `tests/workout.test.mjs` run passed 31/31 with latest-versus-highest measurement coverage.
- `tests/workout.test.mjs` covers custom workout building, unit-aware doses, execution, history, recovery, and progression navigation; `tests/exercise-library.test.mjs` validates catalog steps, pathway order, and workout availability; `tests/coach.test.mjs` covers report content, no-video export, deduplication, and unmeasured stability.
- `node --check` passed for the modified workout and training modules; `git diff --check` passed.
- On commit `b356255`, `Validate handstand coach`, package checks, and Android debug build completed successfully. The iPhone simulator job was still running when last checked; it launches in a simulator and does not verify a physical iPhone. The coach preview was canceled before build because of the old branch allowlist. A new Preview will verify the updated allowlist and root setting.

## Prioritized remaining work

1. Build and inspect a Preview from the current PR branch to confirm the `handstand-coach-demo` project resolves and serves the `preview/` app.
2. Continue improving athlete workout and progress experiences and review remaining coach flows.
3. Perform physical-iPhone checks after someone can install the iOS build on a device; simulator/browser results are not a substitute.

## Blockers and review

- Physical iPhone camera, offline, restart, and safe-area verification needs a real device and a signed install. Do not claim it was completed from simulator checks.
- No human review is required for the completed product changes. The coach root correction is an external project setting; a Preview build is still needed because automatic deployments were skipped before build.
