import { angle, median, visiblePoint } from './analysis-pipeline.js';

const sides = {left: [11, 13, 15, 23, 25, 27], right: [12, 14, 16, 24, 26, 28]};
const distance = (a,b) => Math.hypot(a.x-b.x,a.y-b.y);
const variationLabels = {
  tuck: 'טאק',
  pike: 'פייק',
  stag: 'סטאג (ברך אחת כפופה)',
  'split-or-straddle': 'רגליים מופרדות',
};

function variation(a, b, separation, kneesAboveHips) {
  if (a.kneeAngle <= 133 && b.kneeAngle <= 133 && a.hipAngle <= 125 && b.hipAngle <= 125)
    return 'tuck';
  if (kneesAboveHips && Math.min(a.kneeAngle, b.kneeAngle) <= 131 &&
      Math.max(a.kneeAngle, b.kneeAngle) >= 155) return 'stag';
  if (kneesAboveHips && separation >= .75 && a.kneeAngle >= 152 && b.kneeAngle >= 152)
    return 'split-or-straddle';
  if (a.kneeAngle >= 153 && b.kneeAngle >= 153 && a.hipAngle <= 137 && b.hipAngle <= 137)
    return 'pike';
  return null;
}

function observe(frame, side, visible, minScale) {
  const arm = sides[side].slice(0,3).map(i => frame?.[i]);
  const legs = Object.values(sides).map(ids => [ids[0], ...ids.slice(3)].map(i => frame?.[i]));
  if (![...arm, ...legs.flat()].every(visible)) return null;
  const [shoulder, elbow, wrist] = arm, [, hip] = legs[side === 'left' ? 0 : 1];
  const scale = distance(shoulder, hip);
  if (scale < minScale || shoulder.y - hip.y < .87 * scale || wrist.y - shoulder.y < .5 * scale ||
      Math.abs(shoulder.x-wrist.x) > .60 * scale) return null;
  const segments = [[shoulder, elbow], [elbow, wrist],
    ...legs.flatMap(([,h,k,a]) => [[h,k], [k,a]])];
  if (segments.some(([a,b]) => distance(a,b) < .18*scale)) return null;
  const elbowDegrees = angle(shoulder, elbow, wrist), shoulderDegrees = angle(elbow, shoulder, hip);
  if (elbowDegrees < 143 || shoulderDegrees < 145) return null;
  const [left, right] = legs.map(([s,h,k,a]) => ({
    ankle:a, kneeAngle:angle(h,k,a), hipAngle:angle(s,h,k), knee:k, hip:h,
  }));
  const kneesAboveHips = [left,right].some(l => l.hip.y-l.knee.y >= .15*scale);
  const pattern = variation(left, right, distance(left.ankle,right.ankle)/scale, kneesAboveHips);
  if (!pattern) return null;
  const pose = [shoulder, hip, left.knee, left.ankle, right.knee, right.ankle]
    .map(p=>({x:(p.x-wrist.x)/scale, y:(p.y-wrist.y)/scale}));
  return {pattern, pose, elbowDegrees, shoulderDegrees,
    leftKneeDegrees:left.kneeAngle, rightKneeDegrees:right.kneeAngle};
}

function stable(a,b,dt) {
  return !!a && !!b && a.pattern === b.pattern && dt > 0 && dt <= .2 + 1e-9 &&
    a.pose.every((p,i) => distance(p,b.pose[i]) <= 1.6 * dt) &&
    Math.abs(a.elbowDegrees-b.elbowDegrees) <= 70 * dt;
}

export function observeHandstandVariation({frames, timestamps, width, height} = {}) {
  if (!Array.isArray(frames) || !Array.isArray(timestamps) || frames.length !== timestamps.length ||
      !Number.isFinite(width) || !Number.isFinite(height) || !(width > 0 && height > 0) ||
      timestamps.some((time,i) => !Number.isFinite(time) || time < 0 || (i && time <= timestamps[i-1]))) return null;
  const visible = p => visiblePoint(p,width,height) && p.v <= 1;
  let best = null;
  for (const side of Object.keys(sides)) {
    const samples = frames.map(f => observe(f,side,visible,Math.min(width,height)*.085));
    let start = 0;
    for (let end = 1; end <= samples.length; end++) {
      if (end < samples.length && stable(samples[end-1],samples[end],timestamps[end]-timestamps[end-1])) continue;
      const seconds = timestamps[end-1]-timestamps[start];
      if (end-start >= 12 && seconds >= 1.5-1e-9 && (!best || seconds > best.hold.seconds)) {
        const rows = samples.slice(start,end);
        const angles = Object.fromEntries(['elbowDegrees','shoulderDegrees','leftKneeDegrees','rightKneeDegrees']
          .map(key => [key,median(rows.map(s => s[key]))]));
        best = {pattern:rows[0].pattern, side, angles,
          hold:{start:timestamps[start],end:timestamps[end-1],seconds,samples:rows.length,
            startFrame:start,endFrame:end-1,startObserved:false,endObserved:false,censored:true}};
      }
      start=end;
    }
  }
  return best;
}

export function handstandVariationNote(observation, includeAngles) {
  const label = variationLabels[observation?.pattern];
  if (!label) return '';
  const lead = `מנח רגליים שנצפה בהיטל: ${label}. `;
  const elbow = observation.angles?.elbowDegrees, shoulder = observation.angles?.shoulderDegrees;
  const side = observation.side === 'left' ? 'שמאל' : 'ימין';
  const detail = includeAngles && Number.isFinite(elbow) && Number.isFinite(shoulder)
    ? `בצד ${side} נמדדו ${Math.round(elbow)}° במרפק ו־${Math.round(shoulder)}° בכתף. ` : '';
  const cue = includeAngles && elbow >= 143 && elbow < 158
    ? 'נראה כיפוף במרפק בצד שנמדד. נסו מנח רגליים שקל יותר להחזיק בו והשוו את זווית המרפק בניסיון הבא.'
    : 'למעקב אחרי המנח, נסו לצלם את שתי הרגליים לכל אורך ההחזקה.';
  return lead + detail + cue;
}
