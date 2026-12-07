# Character and animation handoff (2026-12-07)

Owner from now on: the second session, on the RTX 4060 machine. The app session no longer works on character art or animation.

## What the user asked for
- One recognisable MOVALYT athlete for the app and for Instagram/TikTok videos.
- A clean, high-quality 3D finish (alternative A) with the muscle definition and sharp illustrated style of alternative B.
- No facial scars, no permanent green muscle highlight, athletic proportions, correct anatomy.
- The 3D skeleton decides the pose; AI only does the finish. The source pose itself must be checked, not only image-to-skeleton agreement.
- Animation: fix hair, shadows and distortion; test pull-up, dips, push-up, handstand push-up; consistent identity through the motion; free solutions only.
- At least 10 diverse trial exercises before mass production.
- No paid services, credits or plan upgrades. No merge to `main`.

## Where things stand
- A+B merge exists in two variants (`images/V1_*`, `images/V2_*` in the transfer package). V1: swept-up quiff. V2: textured forward crop with front tuft. The user has **not chosen yet**; V2 was recommended.
- Pipeline: MakeHuman/MPFB mannequin posed in Blender `bpy` -> AI repaint (Codex CLI, built-in `image_gen`) -> `check_pose.py` overlay and re-alignment. The repaint shifts or scales the figure (up to about 26 px at 600x400), so always use the `_aligned` output.
- Animation prototype (camera-projected texture on the rig, `anim_block.py`) works only for small motion: hair outside the mesh is clipped, there is no floor shadow, hidden surfaces smear. Suggested next step: build the stylised character directly in 3D (CC0 MPFB hair, rigged shorts, wristbands, real shadows) and animate it with the IK in `moves.py`.

## Scripts (`design/character/scripts/`)
- `setup_mpfb.py`, `build_human.py`: install MPFB for this venv and create `athlete_base.blend`.
- `pose_render.py`: static holds `planche`, `straddle`, `tuck`, `handstand`, `frontlever`, with a centre-of-mass solver (de Leva segment masses). Writes `{pose}_joints.json`.
- `moves.py`: `pushup`, `hspu`, `pullup`, `dips`, `squat`, `lsit`. Two-bone IK with fixed hand and foot contacts, any frame or `--anim N`, and automatic checks written to `renders/moves/{move}_checks.json`. `--check-only` skips rendering. It reads shared helpers out of `pose_render.py`, so keep both files together.
- `check_pose.py`: overlay and alignment of a repaint against the 3D joints.
- `codex-*.txt`: prompts used for the repaints.

Environment used: Python 3.13 venv with `bpy` 5.2.5 and `numpy`, `ffmpeg` on PATH, `BLENDER_USER_RESOURCES` pointing at a private folder. The scripts expect to sit in `<root>/scripts/` next to `<root>/athlete_base.blend`. On a GPU machine switch `scene.cycles.device` to GPU; the scripts pin CPU with 4 threads.

## Correction that affects earlier images
The handstand reference had **reversed hands** (fingers toward the chest side). Fingers must point toward the athlete's back side when inverted. Fixed in `pose_render.py` (`hand_dir=-1.0`). Every earlier handstand image, including repaints including handstand panels in sheets, copies the error and must be regenerated. The overlay check could not catch it because the repaint matched the wrong skeleton.

## Latest automatic checks (`moves.py`, 9 frames, start and end positions)
- Hand and foot contacts: 0 to 2.2 mm error.
- Floor: within -10 mm to +2 mm of the floor at hands, feet and head (HSPU head touches at the bottom).
- Push-up: body line 175 deg, elbows 176 -> 39 deg. HSPU: elbows 171 -> 83 deg. Pull-up: elbows 174 -> 45 deg, chin clears the bar. Dips: shoulder reaches elbow height at the bottom. Squat: knees 170 -> 59 deg, mass over the feet. L-sit: tuck to straight legs, clear of the floor.
- These are geometric checks. They are not a coach's approval; a qualified coach should still review technique.

## Known issues
- In `moves.py` renders, the **first** frame sometimes shows a stray piece of shorts mesh or patches on the chest. Later frames are clean. Not investigated.
- Pull-up grip and HSPU head placement deserve a close visual review at full resolution.
- The finger and toe posing is approximate on bars.
- The logo should be composited as vector art, not drawn by the AI.

## Privacy
This repository is public. Keep competitor screenshots, personal data, reference images and unapproved character art out of Git; character images travel in the transfer package only.
