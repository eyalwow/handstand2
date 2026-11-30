# MOVALYT product development progress

**Branch:** `feat/movalyt-athlete-completion`  
**Pull request:** [#51](https://github.com/eyalwow/handstand2/pull/51), open draft stacked on #50. No changes have been merged into `main`.

## Completed batches

- **Custom workout creation** — athletes can choose and order up to eight supported exercises, name the session, and start it in the existing resumable workout flow. Exercises retain existing plan prescriptions when available; other supported exercises receive unit-aware defaults. The builder is gated while an active or unreadable saved workout exists. Regression coverage exercises both the builder and workout page.
- **Weekly activity view** — training history now shows a seven-day, local-calendar chart with per-day saved-workout counts and accessible date/count labels. The existing “last seven days” total now uses the same calendar window.
- **Coach report export** — coaches and athletes can download a text-only result summary with measured scores, duration, and local drill recommendations. It excludes video and images, marks unmeasured stability accurately, and deduplicates repeated recommendations.
- **Skill progression content** — the exercise catalog now includes step-by-step planche and Front Lever variations, suggested progressions for handstands, and accessible previous/next movement links. All pathway exercises are executable in custom workouts with short, unit-aware starter targets. Unsupported illustrations are identified accurately rather than implied to be broken.
- **Coach project root** — Vercel's `handstand-coach-demo` project was configured to use the repository's existing `preview/` app instead of missing `coach-app/`. The Vercel API accepted the change. Automatic branch deployments were skipped by Vercel's ignored build step, so a manual Preview is needed to verify it. No production deployment was started.

## Verification

- `node --test tests/*.test.*`: 168/168 passed after the skill-path change.
- `tests/workout.test.mjs` covers custom workout building, unit-aware doses, execution, history, recovery, and progression navigation; `tests/exercise-library.test.mjs` validates catalog steps, pathway order, and workout availability; `tests/coach.test.mjs` covers report content, no-video export, deduplication, and unmeasured stability.
- `node --check` passed for the modified workout and training modules; `git diff --check` passed.
- At the fetched base head, PR #51's `Validate handstand coach` and `MOVALYT native preparation` Actions runs completed successfully. The athlete Vercel status passed. The coach Vercel failures were for deployments created before its project root was corrected; verification of the new setting awaits the next branch deployment.

## Prioritized remaining work

1. Create a Preview deployment to verify `handstand-coach-demo` from `preview/`; automatic branch deployment was skipped by Vercel's ignored build step.
2. Continue improving athlete workout and progress experiences and review remaining coach flows.
3. Perform physical-iPhone checks after someone can install the iOS build on a device; simulator/browser results are not a substitute.

## Blockers and review

- Physical iPhone camera, offline, restart, and safe-area verification needs a real device and a signed install. Do not claim it was completed from simulator checks.
- No human review is required for the completed product changes. The coach root correction is an external project setting; a Preview build is still needed because automatic deployments were skipped before build.
