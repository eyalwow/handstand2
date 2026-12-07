import test from 'node:test';
import assert from 'node:assert/strict';
import {analyzeHorizontalHold} from '../vercel-app/horizontal-hold-analysis.js';
import {horizontalHoldCue} from '../vercel-app/horizontal-hold-coaching.js';
import {exerciseById} from '../vercel-app/analysis-catalog.js';
import {readVariationHistory, saveVariationObservation} from '../vercel-app/variation-history.js';

const basePoses = {
  tuck: [[295, 279], [330, 325]],
  'advanced-tuck': [[350, 245], [400, 280]],
  'super-advanced-tuck': [[395, 245], [438, 290]],
  full: [[428, 300], [510, 300]],
  lean: [[428, 374], [510, 402]],
};

function pose(family, variant) {
  const frame = Array(33).fill(null);
  for (const side of [0, 1]) {
    const arm = family === 'planche' ? [[214, 352], [230, 408]] : [[200, 210], [200, 120]];
    const [knee, ankle] = basePoses[variant] ||
      (variant === 'one-leg' && side ? basePoses.tuck : basePoses.full);
    const points = [[11,200,300],[13,...arm[0]],[15,...arm[1]],[23,350,variant === 'lean' ? 348 : 300],
      [25,knee[0],knee[1] + (variant === 'straddle' && side ? -30 : 0)],
      [27,ankle[0],ankle[1] + (variant === 'straddle' && side ? -86 : 0)]];
    for (const [id,x,y] of points) frame[id+side] = {x:x + side*2,y,v:.93};
  }
  return frame;
}
const input = (family, selected, variant = selected.replace(/-band$/, '')) => ({
  exerciseId: family+'-'+selected, sideViewConfirmed: true, width:640, height:480,
  frames:Array.from({length:33},()=>pose(family, variant)),
  timestamps:Array.from({length:33},(_,i)=>i*.1),
});

test('the six bilateral leg patterns route for both families; band is a declaration',()=>{
  for (const family of ['planche','front-lever']) {
    for (const variation of ['tuck','advanced-tuck','super-advanced-tuck','one-leg','straddle','full']) {
      for (const band of ['', '-band']) {
        const result = analyzeHorizontalHold(input(family, variation+band));
        assert.equal(result.status,'observed',family+' '+variation);
        assert.equal(result.detectedVariation,variation);
        assert.equal(result.variationStatus,'compatible');
        assert.equal(result.declaredAssistance,band ? 'band' : 'none');
        assert.equal(result.variantVerified,false);
        assert.equal(result.score,null);
        assert.equal(result.hold.start,0);
        assert.equal(result.hold.seconds,3.2);
      }
    }
  }
  const lean = analyzeHorizontalHold(input('planche','lean'));
  assert.equal(lean.detectedVariation,'lean');
  assert.equal(analyzeHorizontalHold({...input('planche','lean'),exerciseId:'planche-full'}).status,'insufficient');
});

test('wrong selection and obscured bilateral evidence cannot certify a variant or trigger its cue',()=>{
  const wrong = analyzeHorizontalHold(input('front-lever','full','tuck'));
  assert.equal(wrong.variationStatus,'different');
  assert.equal(horizontalHoldCue(wrong,exerciseById(wrong.exerciseId)),null);
  const hidden = input('front-lever','full');
  for (const frame of hidden.frames) frame[26].v=.3;
  const partial = analyzeHorizontalHold(hidden);
  assert.equal(partial.status,'observed');
  assert.equal(partial.variationStatus,'unclear');
  assert.equal(partial.metrics.rightKneeDegrees,null);
});

test('selects a coherent side, retains the first source sample, and breaks at motion or tracking gaps',()=>{
  const data = input('front-lever','full');
  data.frames.forEach((frame,i)=>{frame[12].v=i%2 ? .99 : .91; frame[11].v=i%2 ? .90 : .99;});
  assert.equal(analyzeHorizontalHold(data).hold.seconds,3.2);
  data.frames[16]=null;
  const split=analyzeHorizontalHold(data);
  assert.equal(split.status,'observed');
  assert.ok(Math.abs(split.hold.seconds-1.5)<1e-9);
  data.timestamps[16]=data.timestamps[15];
  assert.equal(analyzeHorizontalHold(data).reason,'invalid-timing');

  const moving=input('front-lever','full');
  moving.frames.forEach((frame,i)=>{for(const p of frame.filter(Boolean))p.x+=i*18;});
  assert.equal(analyzeHorizontalHold(moving).status,'insufficient');
});

test('the report restores new experimental measurements as well as legacy observations',()=>{
  let content='[]';
  const storage={getItem:()=>content,setItem:(_,v)=>{content=v;}};
  const result=analyzeHorizontalHold(input('planche','full-band'));
  saveVariationObservation(storage,result,'2026-12-07T00:00:00Z','planche');
  saveVariationObservation(storage,{...analyzeHorizontalHold(input('front-lever','full')),model:'front-lever-observation-v1'},
    '2026-11-07T00:00:00Z','legacy');
  const rows=readVariationHistory(storage);
  assert.deepEqual(rows.map(row=>row.id),['planche','legacy']);
  assert.equal(rows[0].declaredAssistance,'band');
  assert.throws(()=>saveVariationObservation(storage,{...result,model:'front-lever-observation-v1'}));
  assert.throws(()=>saveVariationObservation(storage,analyzeHorizontalHold(input('planche','full','tuck'))));
  assert.deepEqual(readVariationHistory(storage).map(row=>row.id),['planche','legacy']);
});

test('a pause between flat-trunk pulls is separated from a static Front Lever',()=>{
  const data=input('front-lever','full');
  data.frames.forEach((frame,i)=>{
    if(i>=7&&i<26)return;
    for(const side of [0,1]){
      frame[11+side].y=240;
      frame[13+side]={x:247+side*2,y:213,v:.93};
      frame[23+side].y=240;
    }
  });
  assert.equal(analyzeHorizontalHold(data).reason,'dynamic-pulling');
  const cropped={...data,frames:data.frames.slice(7,26),timestamps:data.timestamps.slice(7,26)};
  assert.equal(analyzeHorizontalHold(cropped).status,'observed','unseen context cannot rule out a hold');
});

test('a longer hold of another progression does not replace the requested attempt',()=>{
  const clip=input('front-lever','tuck');
  clip.frames=[...clip.frames.slice(0,22),null,...input('front-lever','full').frames];
  clip.timestamps=clip.frames.map((_,i)=>i*.1);
  const selected=analyzeHorizontalHold(clip);
  assert.equal(selected.detectedVariation,'tuck');
  assert.equal(selected.variationStatus,'compatible');
  assert.equal(selected.hold.start,0);
  const neutral=analyzeHorizontalHold({...clip,preferSelectedVariation:false});
  assert.equal(neutral.detectedVariation,'full');
  assert.ok(neutral.hold.start>2.2);
});

test('prior experimental measurements stay readable across an engine version change',()=>{
  const r=analyzeHorizontalHold(input('planche','tuck'));
  const older={...r,model:'horizontal-hold-v1',date:'2026-12-07T00:00:00Z',id:'previous'};
  const storage={getItem:()=>JSON.stringify([older])};
  assert.equal(readVariationHistory(storage)[0].id,'previous');
});
