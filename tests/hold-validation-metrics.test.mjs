import test from 'node:test';
import assert from 'node:assert/strict';
import { archiveCase, blindHold, aggregateArchive, validateArchiveManifest } from '../scripts/hold-validation-metrics.mjs';

const hold = {start:2,end:5};
const observed = (variation, window = hold) => ({
  status:'observed',hold:window,variation,observedSide:'left',angles:{elbow:165,knee:172},
});
const reference = (family,variation,window = hold) => ({
  exerciseId: family==='handstand'?family:family+'-'+variation, family, variation, hold:window,
  outcome:'completed',attempt:{start:0,end:10},angles:{side:'left',degrees:{elbow:170,knee:176}},
});

test('blind family hypotheses abstain on competing families and keep Planche probes in one family',()=>{
  const planche = {'planche-full':observed('full'), 'planche-lean':observed('lean',{start:2,end:6})};
  assert.equal(blindHold(planche).family,'planche');
  assert.equal(blindHold(planche).variation,'lean');
  assert.deepEqual(blindHold({...planche,handstand:observed('standard')}),{status:'ambiguous'});
  assert.deepEqual(blindHold({'planche-full':{status:'unavailable'}}),{status:'none'});
});

test('an incorrect family or a disjoint hold gets no credit; short failed attempts remain negative controls',()=>{
  const positive={camera:'side',truth:reference('planche','full')};
  const wrongFamily=archiveCase(positive,{handstand:observed('standard')},null);
  assert.equal(wrongFamily.familyMatched,false);
  const disjoint=observed('full',{start:6,end:9});
  const wrongTime=archiveCase(positive,{'planche-full':disjoint},disjoint);
  assert.equal(wrongTime.familyMatched,false);
  assert.deepEqual(wrongTime.errors,{});
  const truth={...positive.truth,outcome:'failed',hold:{start:2,end:2.7}};
  assert.equal(archiveCase({...positive,truth},{'planche-full':observed('full')},null).expected,'no-hold');
  truth.hold.censoredEnd=true;
  assert.equal(archiveCase({...positive,truth},{'planche-full':observed('full')},null).expected,'uncertain');
});

test('paired comparisons separate cropped spans and compare angles only on the known visible side',()=>{
  const truth=reference('handstand','standard',{...hold,censoredEnd:true});
  const clip={camera:'side',truth};
  const output=observed('standard',{start:2.1,end:4.9});
  const result=archiveCase(clip,{handstand:output},output);
  assert.equal(result.familyMatched,true);
  assert.ok(result.errors.observed_span_s < 0);
  assert.equal(result.errors.duration_s,undefined);
  assert.equal(result.errors.end_s,undefined);
  assert.equal(result.errors.angle_elbow,-5);
  const otherSide=archiveCase(clip,{handstand:output},{...output,observedSide:'right'});
  assert.equal(otherSide.errors.angle_elbow,undefined);
  const aggregate=aggregateArchive([
    {...clip,baseline:otherSide,candidate:result,id:'private-image-123'},
    {camera:'front',truth:null,error:'private filename'},
  ],{split:'test'});
  assert.equal(aggregate.total.candidate.predictedHolds,1);
  assert.equal(aggregate.total.candidate.unavailableVideo,1);
  assert.equal(aggregate.total.candidate.errors.angle_elbow.pairs,1);
  assert.ok(!('angle_elbow' in aggregate.total.pairedErrors));
  assert.equal(aggregate.total.pairedErrors.observed_span_s.baseline.pairs,1);
  assert.doesNotMatch(JSON.stringify(aggregate),/private/);
});

test('manual annotation schema rejects a hold outside the attempt and unsupported angle keys',()=>{
  const clip={id:'case-001',camera:'side',truth:reference('planche','full')};
  assert.doesNotThrow(()=>validateArchiveManifest({split:'dev',clips:[clip]}));
  const invalid=structuredClone(clip);
  invalid.truth.attempt.end=4;
  assert.throws(()=>validateArchiveManifest({split:'dev',clips:[invalid]}),/reviewed window/);
  clip.truth.angles.degrees.ankle=170;
  assert.throws(()=>validateArchiveManifest({split:'dev',clips:[clip]}),/reviewed window|measured angle/);
});

test('a family label with missing bounds contributes agreement without a false or missed hold',()=>{
  const truth=reference('planche','full');
  delete truth.hold;
  truth.holdUnknown=true;
  truth.outcome='uncertain';
  const clip={camera:'unclear',truth};
  const result=archiveCase(clip,{'planche-full':observed('full')},null);
  assert.equal(result.expected,'label-only');
  assert.equal(result.labelMatched,true);
  const aggregate=aggregateArchive([{...clip,baseline:result,candidate:result}],{split:'dev'});
  assert.equal(aggregate.total.candidate.scoredWindows,0);
  assert.equal(aggregate.total.candidate.falseHoldOnNegative,0);
  assert.equal(aggregate.total.candidate.labelOnly.variantAgreements,1);
});
