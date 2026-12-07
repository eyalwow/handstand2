import { exerciseById } from './analysis-catalog.js';
import { angle, median, visiblePoint } from './analysis-pipeline.js';

export const HORIZONTAL_HOLD_VERSION = 'horizontal-hold-v2';
const sideJoints = {left: [11, 13, 15, 23, 25, 27], right: [12, 14, 16, 24, 26, 28]};
const maximumGap = .2;
const minimumSeconds = 1.5;
const minimumSamples = 12;
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const offset = (a, b) => ({x: a.x - b.x, y: a.y - b.y});

function jointAngle(a, b, c, scale) {
  return a && b && c && Math.min(distance(a, b), distance(b, c)) >= scale * .12
    ? angle(a, b, c) : null;
}

function leg(shoulder, hip, knee, ankle, scale) {
  const kneeAngle = jointAngle(hip, knee, ankle, scale);
  const hipAngle = jointAngle(shoulder, hip, knee, scale);
  return {hipAngle, kneeAngle, ankle, straight: kneeAngle >= 156 && hipAngle >= 148};
}

function variationOf(left, right, scale) {
  if ([left, right].some(l => l.hipAngle === null || l.kneeAngle === null)) return null;
  if (left.straight && right.straight) {
    const separation = distance(left.ankle, right.ankle) / scale;
    if (separation >= .55) return 'straddle';
    if (separation <= .28) return 'full';
  }
  if ((left.straight && right.kneeAngle <= 135 && right.hipAngle <= 143) ||
      (right.straight && left.kneeAngle <= 135 && left.hipAngle <= 143)) return 'one-leg';
  if (Math.max(left.kneeAngle, right.kneeAngle) > 135) return null;
  // These are projected hip-opening ranges. Leave the boundaries ambiguous.
  const hips = [left.hipAngle, right.hipAngle];
  if (hips.every(a => a <= 77)) return 'tuck';
  if (hips.every(a => a >= 84 && a <= 112)) return 'advanced-tuck';
  if (hips.every(a => a >= 120 && a <= 150)) return 'super-advanced-tuck';
  return null;
}

function observe(frame, isVisible, side, exercise, minScale) {
  const vis = i => isVisible(frame?.[i]) ? frame[i] : null;
  const [shoulder, elbow, wrist, hip, knee, ankle] = sideJoints[side].map(vis);
  if (!shoulder || !elbow || !wrist || !hip) return null;
  const scale = distance(shoulder, hip);
  if (scale < minScale) return null;
  const otherSide = side === 'left' ? 'right' : 'left';
  const otherShoulder = vis(sideJoints[otherSide][0]);
  if (otherShoulder && distance(shoulder, otherShoulder) > scale * .65) return null;

  const torso = offset(hip, shoulder);
  const tilt = Math.atan2(Math.abs(torso.y), Math.abs(torso.x)) * 180 / Math.PI;
  const elbowDegrees = jointAngle(shoulder, elbow, wrist, scale);
  const shoulderDegrees = jointAngle(elbow, shoulder, hip, scale);
  if (elbowDegrees === null || shoulderDegrees === null) return null;
  const arm = offset(wrist, shoulder);
  const wristHeight = arm.y / scale;
  const lean = arm.x * Math.sign(torso.x) / scale;
  const legs = Object.fromEntries(Object.entries(sideJoints).map(([name, ids]) =>
    [name, leg(...[ids[0], ...ids.slice(3)].map(vis), scale)]));
  const feet = [legs.left.ankle, legs.right.ankle].filter(Boolean);
  const closestFoot = feet.length ? Math.min(...feet.map(a => (wrist.y - a.y) / scale)) : null;
  const planche = exercise.familyId === 'planche';
  const isLean = exercise.baseVariation === 'lean';
  const armMatches = planche ? wristHeight >= .40 && lean >= .13 : wristHeight <= -.40;
  // Near the wrist level, a side projection cannot separate ground contact
  // from an elevated support surface. Report only compatible geometry.
  const leanShape = closestFoot !== null && Math.abs(closestFoot) <= .29 && legs[side].straight;
  const raisedShape = closestFoot !== null && closestFoot >= .34;
  const compatible = tilt <= (isLean ? 37 : 28) && elbowDegrees >= 142 && armMatches &&
    (!planche || (isLean ? leanShape : raisedShape));
  const footLine = ankle && ((hip.x - shoulder.x) * (ankle.y - shoulder.y) -
    (hip.y - shoulder.y) * (ankle.x - shoulder.x)) / (scale * scale);

  return {compatible, scale, wrist, wristHeight, relativeHip: offset(hip, wrist),
    variation: isLean && compatible ? 'lean' : variationOf(legs.left, legs.right, scale),
    metrics: {trunkTiltDegrees: tilt, elbowDegrees, shoulderDegrees, hipDegrees: legs[side].hipAngle,
      kneeDegrees: legs[side].kneeAngle, leftKneeDegrees: legs.left.kneeAngle,
      rightKneeDegrees: legs.right.kneeAngle, lineDeviationTorsoLengths: Number.isFinite(footLine) ? Math.abs(footLine) : null,
      shoulderLeanTorsoLengths: planche ? lean : null,
      trackingConfidence: Math.min(shoulder.v, elbow.v, wrist.v, hip.v)},
  };
}

function stable(a, b, dt) {
  if (!a?.compatible || !b?.compatible || !(dt > 0 && dt <= maximumGap + 1e-9)) return false;
  const scale = (a.scale + b.scale) / 2;
  return distance(a.wrist, b.wrist) / scale / dt <= 1.1 &&
    distance(a.relativeHip, b.relativeHip) / scale / dt <= .85 &&
    Math.abs(a.metrics.trunkTiltDegrees - b.metrics.trunkTiltDegrees) / dt <= 75 &&
    Math.abs(a.metrics.elbowDegrees - b.metrics.elbowDegrees) / dt <= 90;
}

// A long pause at the bottom of an inverted row can look like a lever.
// Require a visible flexed phase on both sides, with the trunk staying near
// horizontal and the grip staying in the same projected location.
function ringRowContext(rows, timestamps, start, end) {
  const opening = rows[start], closing = rows[end - 1];
  const extended = median(rows.slice(start,end).map(row => row.metrics.elbowDegrees));
  const search = (anchor, direction, edge) => {
    let bent = 0;
    for (let i=anchor+direction; i>=0 && i<rows.length && Math.abs(timestamps[i]-timestamps[anchor])<=1.05; i+=direction) {
      const row=rows[i];
      if (!row || Math.abs(timestamps[i]-timestamps[i-direction])>maximumGap+1e-9 ||
          row.metrics.trunkTiltDegrees>25 || row.wristHeight>-.1 || distance(row.wrist,edge.wrist)>.25*edge.scale) break;
      if (row.metrics.elbowDegrees<=Math.min(132,extended-27)) bent++;
      else bent=0;
      if (bent>=2) return true;
    }
    return false;
  };
  return search(start,-1,opening) && search(end-1,1,closing);
}

function candidatesFor(frames, timestamps, side, isVisible, exercise, minScale) {
  const rows = frames.map(frame => observe(frame, isVisible, side, exercise, minScale));
  // Stability belongs to an interval. Retain the first sample of a stable
  // pair and break at a failed edge, even when a stable pair begins right after it.
  const holds = [];
  let start = 0, rejectedRow = false;
  for (let end = 1; end <= rows.length; end++) {
    if (end < rows.length && stable(rows[end - 1], rows[end], timestamps[end] - timestamps[end - 1])) continue;
    const seconds = timestamps[end - 1] - timestamps[start];
    if (end - start >= minimumSamples && seconds >= minimumSeconds - 1e-9) {
      if (exercise.familyId === 'front-lever' && ringRowContext(rows, timestamps, start, end)) rejectedRow = true;
      else {
        const observations = rows.slice(start, end);
        holds.push({side, start, end, seconds, observations, variation: stableVariation(observations)});
      }
    }
    start = end;
  }
  return {usable: rows.some(Boolean), holds, rejectedRow};
}

function stableVariation(rows) {
  const counts = new Map();
  for (const {variation} of rows) {
    if (variation) counts.set(variation, (counts.get(variation) ?? 0) + 1);
  }
  return [...counts].find(([, count]) => count >= Math.ceil(rows.length * .8))?.[0] ?? null;
}

export function analyzeHorizontalHold({frames, timestamps, width, height, exerciseId, sideViewConfirmed = false, preferSelectedVariation = true} = {}) {
  const exercise = exerciseById(exerciseId);
  const base = {exerciseId, model: HORIZONTAL_HOLD_VERSION, validated: false, score: null, variantVerified: false};
  const reject = reason => ({...base, status: 'insufficient', reason, hold: null, metrics: null});
  if (!exercise?.baseVariation || !['planche', 'front-lever'].includes(exercise.familyId)) return reject('choose-variation');
  if (!sideViewConfirmed) return reject('camera-angle');
  if (!Array.isArray(frames) || !Array.isArray(timestamps) || frames.length !== timestamps.length ||
      !Number.isFinite(width) || !Number.isFinite(height) || !(width > 0 && height > 0)) return reject('invalid-input');
  if (timestamps.some((t, i) => !Number.isFinite(t) || t < 0 || (i > 0 && t <= timestamps[i - 1]))) return reject('invalid-timing');
  const isVisible = p => visiblePoint(p, width, height) && p.v <= 1;
  const tracks = Object.keys(sideJoints).map(side =>
    candidatesFor(frames, timestamps, side, isVisible, exercise, Math.min(width, height) * .075));
  const holds = tracks.flatMap(track => track.holds).sort((a, b) => b.seconds - a.seconds);
  const selected = (preferSelectedVariation && holds.find(hold => hold.variation === exercise.baseVariation)) || holds[0];
  if (!selected) {
    if (tracks.some(track => track.rejectedRow)) return reject('dynamic-pulling');
    return reject(tracks.some(track => track.usable) ? 'no-hold' : 'tracking-or-view');
  }

  const {side, start, end, seconds, observations, variation: detectedVariation} = selected;
  const variationStatus = !detectedVariation ? 'unclear' :
    detectedVariation === exercise.baseVariation ? 'compatible' : 'different';
  const metric = key => {
    const values = observations.map(row => row.metrics[key]).filter(Number.isFinite);
    return values.length >= Math.ceil(observations.length * .8) ? median(values) : null;
  };
  const metrics = Object.fromEntries(Object.keys(observations[0].metrics).map(key => [key, metric(key)]));
  if (detectedVariation !== 'full') metrics.lineDeviationTorsoLengths = null;
  return {...base, status: 'observed', reason: null, detectedVariation, variationStatus,
    declaredAssistance: exercise.assistance,
    hold: {start: timestamps[start], end: timestamps[end - 1], seconds, samples: observations.length},
    metrics: {...metrics, observedSide: side},
  };
}
