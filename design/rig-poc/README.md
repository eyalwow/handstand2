# Pose-from-data prototype

Not part of the app and not an approved asset. It tests whether one rigged athlete can illustrate every exercise from a few direction vectors.

- `athlete.glb`: copied unchanged from `feat/movalyt-blender-rig-pilot` (`artwork/blender-pilot/MOVALYT-Athlete-v001.glb`), derived from the CC0 Quaternius base character; see `QUATERNIUS-LICENSE.txt`.
- `rig.js`: pose retargeting, floor and bar contact, and the pose definitions.
- `index.html`: renderer with three treatments and the alignment line.
- `shoot.cjs`, `make-set.cjs`: render PNG/WebP stills with the globally installed Playwright.

Run from this folder (three.js 0.187.0, MIT):

```powershell
npm install --no-save --ignore-scripts three@0.187.0
node make-set.cjs
node shoot.cjs set.json
```

Output goes to `out/` (ignored). Known limits: poses are not coach approved; contacts are solved only for hands and toes; no transitions between exercises; male figure only.
