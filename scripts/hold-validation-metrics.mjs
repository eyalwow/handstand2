export const ARCHIVE_PROTOCOL = 'archive-hold-v1';
export const PROBES = Object.freeze({
  handstand: 'handstand',
  'planche-full': 'planche',
  'planche-lean': 'planche',
  'front-lever-full': 'front-lever',
});
const variants = ['baseline', 'candidate'];
const minimumHoldSeconds = 1.5;
const matchThreshold = .5;
const cameras = new Set(['side', 'oblique', 'front', 'unclear']);
const angleKeys = ['elbow', 'shoulder', 'hip', 'knee'];
const supportedFamilies = new Set(Object.values(PROBES));

const span = h => h.end - h.start;
const validWindow = h => Number.isFinite(h?.start) && Number.isFinite(h?.end) &&
  h.start >= 0 && h.end > h.start && h.end <= 120;
const iou = (a, b) => Math.max(0, Math.min(a.end, b.end) - Math.max(a.start, b.start)) /
  (Math.max(a.end, b.end) - Math.min(a.start, b.start));
const observed = output => output?.status === 'observed' && validWindow(output.hold);

export function validateArchiveManifest(manifest) {
  if (!['dev', 'test'].includes(manifest.split) || !Array.isArray(manifest.clips) || !manifest.clips.length)
    throw new Error('Use a nonempty, split-specific archive manifest');
  for (const clip of manifest.clips) {
    const truth = clip.truth;
    if (!cameras.has(clip.camera) || (truth !== null && (!truth || !validWindow(truth.attempt) ||
        !['completed', 'failed', 'uncertain'].includes(truth.outcome) ||
        (truth.hold && (!validWindow(truth.hold) ||
          truth.hold.start < truth.attempt.start || truth.hold.end > truth.attempt.end))))) {
      throw new Error('Invalid reviewed window: ' + clip.id);
    }
    if (truth?.angles && (!truth.hold || !['left', 'right'].includes(truth.angles.side) ||
        !Object.entries(truth.angles.degrees ?? {}).length ||
        Object.entries(truth.angles.degrees).some(([joint, value]) =>
          !angleKeys.includes(joint) || !Number.isFinite(value) || value < 0 || value > 180))) {
      throw new Error('Invalid independently measured angle: ' + clip.id);
    }
  }
}

export function blindHold(probes) {
  const hits = Object.entries(PROBES)
    .filter(([id]) => observed(probes[id]))
    .map(([id, family]) => ({family, output: probes[id]}));
  if (!hits.length) return {status: 'none'};
  if (new Set(hits.map(hit => hit.family)).size > 1) return {status: 'ambiguous'};
  const {family, output} = hits.sort((a, b) => span(b.output.hold) - span(a.output.hold))[0];
  return {status: 'observed', family, hold: output.hold, variation: output.variation ?? null};
}

function expectedHold(truth) {
  const targeted = supportedFamilies.has(truth?.family);
  if (targeted && (truth.holdUnknown || truth.outcome === 'uncertain')) return 'label-only';
  if (truth?.outcome === 'uncertain') return 'uncertain';
  if (!targeted) return 'no-hold';
  if (!truth.hold) return 'no-hold';
  if (span(truth.hold) >= minimumHoldSeconds - 1e-9) return 'hold';
  return truth.hold.censoredStart || truth.hold.censoredEnd ? 'uncertain' : 'no-hold';
}

export function archiveCase(clip, probes, conditioned) {
  const truth = clip.truth;
  const expected = expectedHold(truth);
  const blind = blindHold(probes);
  const familyMatched = expected === 'hold' && blind.status === 'observed' && blind.family === truth.family &&
    iou(blind.hold, truth.hold) >= matchThreshold;
  const labelMatched = expected === 'label-only' && blind.status === 'observed' &&
    blind.family === truth.family &&
    Math.max(0, Math.min(blind.hold.end, truth.attempt.end) - Math.max(blind.hold.start, truth.attempt.start)) /
      span(blind.hold) >= matchThreshold;
  const match = expected === 'hold' && observed(conditioned) && iou(conditioned.hold, truth.hold) >= matchThreshold;
  const errors = {};
  if (match) {
    const reference = truth.hold, measured = conditioned.hold;
    if (!reference.censoredStart) errors.start_s = measured.start - reference.start;
    if (!reference.censoredEnd) errors.end_s = measured.end - reference.end;
    const complete = !reference.censoredStart && !reference.censoredEnd;
    if (complete) errors.duration_s = span(measured) - span(reference);
    else errors.observed_span_s = span(measured) - span(reference);
    if (truth.angles?.side === conditioned.observedSide && clip.camera === 'side') {
      for (const [key, target] of Object.entries(truth.angles.degrees)) {
        const value = conditioned.angles?.[key];
        if (Number.isFinite(value)) errors['angle_' + key] = value - target;
      }
    }
  }
  return {expected, blind, familyMatched, labelMatched, matchedConditionedHold: match,
    conditionedStatus: conditioned?.status ?? 'not-applicable', conditionedVariant: conditioned?.variation ?? null,
    errors};
}

function errorStats(numbers) {
  return {pairs: numbers.length,
    mae: numbers.length ? numbers.reduce((total, x) => total + Math.abs(x), 0) / numbers.length : null,
    bias: numbers.length ? numbers.reduce((total, x) => total + x, 0) / numbers.length : null};
}

function summarize(clips) {
  const output = {};
  const ratio = (numerator, denominator) => denominator ? numerator / denominator : null;
  for (const version of variants) {
    const rows = clips.filter(clip => ['hold', 'no-hold'].includes(expectedHold(clip.truth)));
    const labelRows = clips.filter(clip => expectedHold(clip.truth) === 'label-only');
    const results = rows.flatMap(clip => clip[version] ? [{clip, result: clip[version]}] : []);
    const positive = rows.filter(clip => expectedHold(clip.truth) === 'hold');
    const candidates = results.filter(({result}) => result.blind.status === 'observed');
    const hits = results.filter(({result}) => result.familyMatched);
    const eligibleVariants = positive.filter(clip => clip.truth.variation);
    const matchedVariants = hits.filter(({clip}) => clip.truth.variation);
    const labeledVariants = matchedVariants.filter(({result}) => result.blind.variation);
    const correctVariants = labeledVariants.filter(({clip, result}) => result.blind.variation === clip.truth.variation);
    const conditionedVariants = results.filter(({clip, result}) =>
      clip.truth?.variation && result.matchedConditionedHold && result.conditionedVariant);
    const conditionedCorrect = conditionedVariants.filter(({clip, result}) => result.conditionedVariant === clip.truth.variation);
    const errors = {};
    const keys = new Set(results.flatMap(({result}) => Object.keys(result.errors)));
    for (const key of keys)
      errors[key] = errorStats(results.map(({result}) => result.errors[key]).filter(Number.isFinite));
    const confusion = new Map();
    for (const {clip, result} of results) {
      const expected = result.expected === 'hold' ? clip.truth.family : 'no-hold';
      const predicted = result.blind.family ?? result.blind.status;
      const key = JSON.stringify([expected, predicted]);
      confusion.set(key, (confusion.get(key) ?? 0) + 1);
    }
    const labelMatches=labelRows.filter(clip => clip[version]?.labelMatched);
    const labelVariants=labelMatches.filter(clip=>clip.truth.variation && clip[version].blind.variation);
    output[version] = {labelOnly:{windows:labelRows.length, familyAgreements:labelMatches.length,
        variantPredictions:labelVariants.length,
        variantAgreements:labelVariants.filter(clip=>clip.truth.variation===clip[version].blind.variation).length},
      windows: clips.length, scoredWindows: rows.length, unavailableVideo: rows.length - results.length,
      expectedHolds: positive.length, predictedHolds: candidates.length, matchedFamilyHolds: hits.length,
      precision: ratio(hits.length, candidates.length), recall: ratio(hits.length, positive.length),
      falseHoldOnNegative: candidates.filter(({result}) => result.expected === 'no-hold').length,
      ambiguous: results.filter(({result}) => result.blind.status === 'ambiguous').length,
      eligibleVariants: eligibleVariants.length, predictedVariantsOnMatchedFamily: labeledVariants.length,
      correctVariants: correctVariants.length, variantAccuracyOnLabeledMatches: ratio(correctVariants.length, labeledVariants.length),
      variantRecall: ratio(correctVariants.length, eligibleVariants.length),
      referenceAngles: Object.fromEntries(angleKeys.map(key => [key, positive.filter(clip =>
        clip.camera === 'side' && Number.isFinite(clip.truth.angles?.degrees?.[key])).length])),
      matchedConditionedHolds: results.filter(({result}) => result.matchedConditionedHold).length,
      conditionedLabeledVariants: conditionedVariants.length,
      conditionedCorrectVariants: conditionedCorrect.length,
      conditionedVariantAccuracy: ratio(conditionedCorrect.length, conditionedVariants.length),
      conditionedUnavailable: results.filter(({result}) => result.conditionedStatus === 'unavailable').length,
      errors, confusion: [...confusion].map(([key, count]) => {
        const [reference, prediction] = JSON.parse(key);
        return {reference, prediction, count};
      }),
    };
  }
  const sharedKeys = new Set(clips.flatMap(clip =>
    Object.keys(clip.baseline?.errors ?? {}).filter(key => Number.isFinite(clip.candidate?.errors[key]))));
  output.pairedErrors = Object.fromEntries([...sharedKeys].map(key => {
    const pairs = clips.filter(clip => Number.isFinite(clip.baseline?.errors[key]) && Number.isFinite(clip.candidate?.errors[key]));
    return [key, Object.fromEntries(variants.map(version => [version, errorStats(pairs.map(clip => clip[version].errors[key]))]))];
  }));
  return output;
}

export function aggregateArchive(clips, metadata) {
  const labeledVariants = new Set(clips.flatMap(clip => clip.truth?.variation && clip.truth.exerciseId
    ? [clip.truth.family + '/' + clip.truth.variation] : []));
  return {protocol: ARCHIVE_PROTOCOL, ...metadata, matchIoU: matchThreshold, minimumHoldSeconds,
    total: summarize(clips),
    byCamera: Object.fromEntries([...cameras].map(camera => [camera, summarize(clips.filter(clip => clip.camera === camera))])),
    byReferenceFamily: Object.fromEntries([...new Set(Object.values(PROBES)), 'other', 'none'].map(family =>
      [family, summarize(clips.filter(clip => (clip.truth?.family ?? 'none') === family))])),
    byReferenceVariant: Object.fromEntries([...labeledVariants].sort().map(label => [label, summarize(
      clips.filter(clip => clip.truth?.family + '/' + clip.truth?.variation === label),
    )])),
    byOutcome: Object.fromEntries(['completed', 'failed', 'uncertain', 'no-attempt'].map(outcome =>
      [outcome, summarize(clips.filter(clip => (clip.truth?.outcome ?? 'no-attempt') === outcome))])),
  };
}
