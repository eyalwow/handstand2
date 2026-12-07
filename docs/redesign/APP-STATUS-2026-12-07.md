# App work status on `design/movalyt-redesign` (2026-12-07)

Published branch: not merged, not deployed. The repository is public, so unapproved character art and internal notes are kept out of it. Character and animation work moved to another session; see `HANDOFF-CHARACTER-2026-12-07.md`.

## What was added
| Area | Change |
| --- | --- |
| Navigation | Five tabs: home, training, analysis, skills, progress |
| Home | Week strip, today's scheduled workout, skill path cards, library entry |
| Onboarding | Goal and level choice that drives the existing plan generator |
| Skill paths (`skills.html`) | Eight paths, athlete-marked steps, saved bests, deep link to the matching analysis |
| Progress (`progress.html`) | Totals, week, eight-week chart, bests with trend line, milestones |
| Plans (`plans.html`) | Saved routines with sets, target, rest and order; weekly schedule |
| Player | Hold timer with countdown and per-side flow, rep counter, cues, wake lock, optional auto advance |
| Library | Category chips; start a routine from an exercise's details |
| Analysis | Experimental Planche and Front Lever engines merged; report laid out as tiles |

All new behaviour is in new modules. Engines, thresholds, score policy and existing storage shapes are unchanged by the design work. New keys: `movalyt-skill-progress-v1`, `movalyt-player-prefs-v1`, `movalyt-routines-v1`.

## Verification run on 2026-12-07 (Windows 11)
- `node --test tests/*.test.*`: all pass except one baseline hash check of `handstand-engine.js`, which fails only because the checkout uses CRLF line endings (the LF content matches).
- `mobile`: build and 5/5 tests.
- WebKit 27.2 and Chromium 159 through `playwright-core` from `@playwright/cli`, 390 px, seven screens: no horizontal overflow, no page errors, no axe WCAG 2 A/AA violations; skill mark, routine start, rep set and hold set stored correctly. 320 px overflow was checked in both before the last style change.
- Corrupt stored data: every screen reports it and leaves the data untouched.
- Synthetic planche clip through the experimental engine in the browser: runs to a report. This tests integration only, not accuracy on people.

## Not verified
Physical iOS or Android devices, WKWebView or Android WebView, sound, vibration and wake lock on hardware, screen readers, real athlete videos, 200% text beyond an automated overflow check.

## Open items
- Some older screens still use masculine singular Hebrew; new screens use gender-neutral wording.
- No character art in the app until a character is approved.
- Exercise steps and coaching text have not been reviewed by a qualified coach.
