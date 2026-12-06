import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { ANALYSIS_CATALOG } from '../vercel-app/analysis-catalog.js';
import { analysisFor } from '../vercel-app/analysis-registry.js';
import { measureHandstand, HANDSTAND_MEASUREMENT_VERSION } from '../vercel-app/handstand-measurement.js';
import { analyzeFrontLever } from '../vercel-app/front-lever-analysis.js';

const modules = [
  'analysis-pipeline', 'analysis-registry', 'front-lever-analysis',
  'handstand-measurement', 'handstand-temporal', 'handstand-entry',
  'handstand-fall', 'handstand-score-policy',
];
const hash = createHash('sha256').update(readFileSync(new URL(import.meta.url)));
for (const name of modules) {
  hash.update(readFileSync(new URL(`../vercel-app/${name}.js`, import.meta.url)));
}
const version = 'movalyt-app-' + hash.digest('hex').slice(0, 16);

function measure(input) {
  const { exerciseId, frames, timestamps, width, height, sideViewConfirmed } = input;
  const engine = analysisFor(exerciseId, { allowExperimental: true });
  const poses = frames.map(frame => frame?.map(([x, y, , v]) => ({
    x: x * width, y: y * height, v,
  })) ?? null);
  const request = { frames: poses, timestamps, width, height, exerciseId, sideViewConfirmed };
  if (engine?.exerciseId === 'handstand') {
    const result = measureHandstand(request);
    const val = sideViewConfirmed ? result.hold?.val : null;
    return {
      version: HANDSTAND_MEASUREMENT_VERSION,
      hold: result.timing?.seconds ?? null,
      reason: result.diagnostics.reason,
      angles: val ? {
        elbow_deficit: val.elbow, shoulder_deficit: val.shoulder, lean: val.lean,
      } : {},
    };
  }
  if (engine?.familyId === 'front-lever') {
    const result = analyzeFrontLever(request);
    const val = result.metrics;
    return {
      version: result.model, hold: result.hold?.seconds ?? null,
      reason: result.reason, angles: val ? {
        elbow: val.elbowDegrees, shoulder: val.shoulderDegrees,
        knee: val.kneeDegrees, hip: val.hipDegrees, trunk_tilt: val.trunkTiltDegrees,
      } : {},
    };
  }
  return { version: null, hold: null, reason: 'no-registered-engine', angles: {} };
}

if (process.argv.includes('catalog')) {
  console.log(JSON.stringify(ANALYSIS_CATALOG.map(item => ({
    id: item.id, family: item.familyId, name: item.name, english: item.english,
    category: item.category, variation: item.variation ?? null,
    equipment: item.equipment ?? null, assistance: item.assistance ?? null,
    appEngine: analysisFor(item.id, { allowExperimental: true })?.module ?? null,
  }))));
} else if (process.argv.includes('version')) {
  console.log(version);
} else {
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
  for await (const line of lines) {
    try {
      console.log(JSON.stringify(measure(JSON.parse(line))));
    } catch (error) {
      console.log(JSON.stringify({ error: error.message }));
    }
  }
}
