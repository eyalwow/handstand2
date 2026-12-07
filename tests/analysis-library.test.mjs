import test from 'node:test';
import assert from 'node:assert/strict';
import {ANALYSIS_CATALOG,exerciseById,trainingCatalogId} from '../vercel-app/analysis-catalog.js';
import {EXERCISES} from '../vercel-app/exercise-library.js';
import {analysisFor} from '../vercel-app/analysis-registry.js';
import {variationsFor} from '../vercel-app/analysis-library-ui.js';
import {ANALYSIS_MEDIA,approvedMedia} from '../vercel-app/analysis-media.js';
import {readLibrarySelection,saveLibrarySelection,LIBRARY_SELECTION_KEY} from '../vercel-app/library-state.js';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const memory=(raw)=>{const values=new Map(raw?[[LIBRARY_SELECTION_KEY,raw]]:[]);return {getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v),values};};
test('every legacy analysis ID and training name remains available without changing original objects',()=>{
 const old=['handstand','planche','front-lever','back-lever','muscle-up','pull-up','chin-up','dip','push-up','l-sit','v-sit','human-flag','dragon-flag','pistol-squat','hollow-body','arch-hold','scapular-pull-up','handstand-push-up','toes-to-bar','ring-support',
 ...['tuck','advanced-tuck','one-leg','straddle','full'].map(x=>'front-lever-'+x),...['tuck','advanced-tuck','straddle','full'].map(x=>'planche-'+x),...['tuck','one-leg','full'].map(x=>'l-sit-'+x)];
 for(const id of old)assert.equal(exerciseById(id).historyId,id);
 for(const item of EXERCISES){const entry=exerciseById(trainingCatalogId(item.name));assert.equal(entry.legacyName,item.name);assert.equal(entry.definition,item.tip);assert.equal(entry.engineId,null);assert.equal(item.id,undefined);}
 assert.equal(new Set(ANALYSIS_CATALOG.map(x=>x.id)).size,ANALYSIS_CATALOG.length);
});
test('Planche and Front Lever define six progressions with assistance inside each family; L-sit defines three',()=>{
 for(const family of ['planche','front-lever']){
  const variants=variationsFor(family);assert.equal(variants.length,family==='planche'?13:12);
  for(const base of ['tuck','advanced-tuck','super-advanced-tuck','one-leg','straddle','full']){
   const plain=exerciseById(`${family}-${base}`),band=exerciseById(`${family}-${base}-band`);
   assert.equal(band.familyId,family);assert.equal(band.assistance,'band');assert.equal(plain.baseVariation,band.baseVariation);
   assert.notEqual(plain.historyId,band.historyId);assert.ok(plain.definition&&band.criteria.length&&band.filming.includes('עיגון'));
   assert.equal(analysisFor(band.id,{allowExperimental:true})?.module,'./horizontal-hold-analysis.js');
  }
 }
 assert.equal(variationsFor('l-sit').length,3);assert.equal(variationsFor('handstand').length,0);assert.equal(variationsFor('pull-up').length,0);
});
test('only Handstand and explicit Planche and Front Lever variants dispatch video analysis',()=>{
 const runnable=ANALYSIS_CATALOG.filter(x=>analysisFor(x.id,{allowExperimental:true}));
 const variants=[...variationsFor('front-lever'),...variationsFor('planche')];
 assert.deepEqual(runnable.map(x=>x.id).sort(),['handstand',...variants.map(x=>x.id)].sort());
 for(const variant of variants){
  assert.equal(analysisFor(variant.id),null);
  assert.equal(analysisFor(variant.id,{allowExperimental:true})?.experimental,true);
 }
});
test('selection restores supported and future choices without touching histories; corrupt and future data remain intact',()=>{
 const storage=memory();storage.setItem('handstand-lab-analyses-v1','legacy');storage.setItem('movalyt-variation-observations-v1','observations');
 assert.equal(readLibrarySelection(storage).exerciseId,'handstand');
 for(const id of ['front-lever-full','planche-full-band',trainingCatalogId(EXERCISES[0].name)]){saveLibrarySelection(storage,id);assert.equal(readLibrarySelection(storage).exerciseId,id);}
 assert.equal(storage.getItem('handstand-lab-analyses-v1'),'legacy');assert.equal(storage.getItem('movalyt-variation-observations-v1'),'observations');
 for(const raw of ['broken','{}','{"version":2,"exerciseId":"handstand"}','{"version":1,"exerciseId":"deleted"}']){
  const bad=memory(raw);assert.throws(()=>saveLibrarySelection(bad,'handstand'));assert.equal(bad.getItem(LIBRARY_SELECTION_KEY),raw);
 }
 assert.throws(()=>saveLibrarySelection(storage,'__proto__'));assert.throws(()=>saveLibrarySelection({getItem:()=>null,setItem:()=>{throw Error('quota');}},'handstand'));
});
test('approved illustrations ship only for the intended catalog exercises',()=>{
 const illustrated = Object.values(ANALYSIS_MEDIA).filter(approvedMedia);
 assert.equal(illustrated.length, 25);
 for(const asset of illustrated){
  const bytes = readFileSync(new URL('../vercel-app/'+asset.image, import.meta.url));
  assert.equal(bytes.toString('ascii', 8, 12), 'WEBP', asset.id);
  assert.ok(bytes.length < 32_000, asset.id);
 }
 for(const id of ['front-lever-advanced-tuck','front-lever-straddle']){
  assert.equal(approvedMedia(ANALYSIS_MEDIA[id]), null, id);
 }
 assert.equal(ANALYSIS_MEDIA['front-lever-full-band'].image, './assets/anatomy/banded-full-front-lever.webp');
 assert.equal(ANALYSIS_MEDIA['planche-full-band'].image, './assets/anatomy/banded-full-planche.webp');
 assert.equal(ANALYSIS_MEDIA['l-sit-full'].image, './assets/anatomy/l-sit.webp');
});
test('media approval requires anatomy, identity, support, camera, grayscale, rights and a local still before motion',()=>{
 assert.equal(Object.keys(ANALYSIS_MEDIA).length,ANALYSIS_CATALOG.length);
 const approvals=Object.fromEntries(['same-athlete','anatomy','support','camera','grayscale','rights'].map(k=>[k,true]));
 const asset={status:'approved',image:'./assets/anatomy/planche/full.webp',alt:'Full Planche',approvals};
 assert.ok(approvedMedia(asset));assert.equal(approvedMedia({...asset,image:'https://example.com/full.webp'}),null);
 for(const k of Object.keys(approvals))assert.equal(approvedMedia({...asset,approvals:{...approvals,[k]:false}}),null);
 assert.equal(approvedMedia({...asset,review:[],approvals:{}}),null);
 for(const seconds of [1,5])assert.equal(approvedMedia({...asset,animation:{src:'./assets/anatomy/planche/full.mp4',approved:true,seconds}}).animation,null);
 assert.ok(approvedMedia({...asset,animation:{src:'./assets/anatomy/planche/full.mp4',approved:true,seconds:3}}).animation);
});
test('measurement, scoring, sampling, runtime and Coach source match the approved baselines',()=>{
 // PR #34 snapshot with the real-video sampler, timing and eligibility changes pinned below.
 // Scoring policy, temporal detection, runtime and Coach retain their original pins.
 const baseline={
  "handstand-engine.js": "46f1044ef511782870ce8fe02895a0bc3e7a652fd5a434a7b34b6c6a9c4aaa9e",
  "handstand-measurement.js": "1f66c8a7dff8cfbb9f5a639b8ac7091d576aaf170dd5bad1a5d6e3e5edda02b0",
  "handstand-temporal.js": "2ae69acac4123c0e6533401148776f783475616c33003f19dd1afbced6dd09c2",
  "handstand-score-policy.js": "14fffc29cd6207ce9146f4b309e72ad948d78fb7c905806b6339742988c7e499",
  "handstand-sampling.js": "d308b862aa82f08d72e8f9386ae76ff6d05a8fc8591882e4db9837b27be0a027",
  "video-sampling.js": "273fec540b48c8f1307f41882fdf5c018c17605b9e2f9ee2e440882a15d36ab9",
  "pose-runtime.js": "ee3ad8be5cf922a82c5ad12b312fb08ff108c7e3b600b1787f41ff04b12dea9c",
  "pose-main.js": "5a2316bc9f7a6dd9a680c768f58d8833dc440ed594b01c3f8a692ec8be340593",
  "pose-worker.js": "b611373de35f1bab566ecca24284e48d913da34056cf13f6f1001ea931c83d5c",
  "handstand-coaching.js": "ddd6776d72e7c61dd3d0fcf98968823572534440f3956fc8d0ad54c924f13bc0",
  "server-gemini.js": "e0640dcebb26d5e7b248f925eb94643368629ae7380d84a9f6c76c440ee269bd",
  "ai-feedback.js": "27a3ea356a42635ad37cd7a7931c8c11e6e6290ed5952d5e5cb3a1c19b28cca3"
};
 for(const [file,hash] of Object.entries(baseline)){
  assert.equal(createHash('sha256').update(readFileSync(new URL('../vercel-app/'+file,import.meta.url))).digest('hex'),hash,file);
 }
});

test('family availability and supported filter resolve only actually registered analysis options',async()=>{
 const {analysisAvailability,analysisAvailabilityLabel}=await import('../vercel-app/analysis-registry.js');
 assert.deepEqual(analysisAvailability('handstand'),{status:'active',count:1,hasVariations:false});
 assert.deepEqual(analysisAvailability('front-lever'),{status:'experimental',count:12,hasVariations:true});
 assert.match(analysisAvailabilityLabel('front-lever'),/ניסיוני.*12 וריאציות.*ללא ציון/);
 assert.equal(analysisFor('front-lever',{allowExperimental:true}),null);
 for(const x of ANALYSIS_CATALOG){
  const options=[x,...variationsFor(x.id)].filter(v=>analysisFor(v.id,{allowExperimental:true}));
  const availability=analysisAvailability(x.id);
  assert.equal(availability.status!=='unavailable',options.length>0,x.id);
  assert.equal(availability.count,options.length,x.id);
 }
 assert.deepEqual(analysisAvailability('unknown'),{status:'unavailable',count:0,hasVariations:false});
 assert.deepEqual(analysisAvailability('planche'),{status:'experimental',count:13,hasVariations:true});
 for(const id of ['l-sit','pull-up'])assert.equal(analysisAvailability(id).status,'unavailable');
});
test('Hebrew exercise terminology stays consistent while every original exercise/history identity is preserved',()=>{
 const names={'front-lever':'פרונט לבר','back-lever':'בק לבר',planche:'פלאנץ׳'};
 for(const [id,label] of Object.entries(names))assert.equal(exerciseById(id).name,label);
 for(const family of ['front-lever','planche']){
  for(const [id,label] of Object.entries({tuck:'טאק','advanced-tuck':'אדוונס טאק','super-advanced-tuck':'סופר אדוונס טאק',straddle:'סטראדל',full:'מלא'})){
   assert.equal(exerciseById(family+'-'+id).variationLabel,label);
   assert.equal(exerciseById(family+'-'+id+'-band').variationLabel,label+' עם גומיית עזר');
  }
 }
 assert.ok(ANALYSIS_CATALOG.every(x=>!x.name.includes('מנוף קדמי')));
 // Snapshot of all 167 (id, historyId, legacy training name) tuples, including the expanded skill paths.
 const identities=ANALYSIS_CATALOG.filter(x=>x.id!=='planche-lean').map(x=>[x.id,x.historyId,x.legacyName??null]);
 assert.equal(identities.length,167);
 assert.equal(createHash('sha256').update(JSON.stringify(identities)).digest('hex'),'4d0b645498bf9925f0af106217aab218f3ffc07dd959d8f3988f3e91ffc73e9a');
});
test('Hebrew singular catalog count is grammatical',async()=>{
 const {catalogCountLabel}=await import('../vercel-app/analysis-library-ui.js');
 assert.equal(catalogCountLabel(1),'תרגיל אחד');
 assert.equal(catalogCountLabel(0),'0 תרגילים ומשפחות');
 assert.equal(catalogCountLabel(20),'20 תרגילים ומשפחות');
});

test('family covers use approved full stills and banded full stays within each family',()=>{
 for(const family of ['planche','front-lever']){
  assert.equal(approvedMedia(ANALYSIS_MEDIA[family]).image,approvedMedia(ANALYSIS_MEDIA[family+'-full']).image);
  const band=exerciseById(family+'-full-band');
  assert.ok(band.variation);assert.equal(band.familyId,family);
  assert.equal(ANALYSIS_CATALOG.filter(x=>!x.variation&&x.id.includes('band')).length,0);
 }
});
test('Planche Lean is a unique unassisted Planche choice with grounded feet and the supplied illustration',()=>{
 const lean=exerciseById('planche-lean');
 assert.equal(variationsFor('planche').filter(x=>x.id===lean.id).length,1);
 assert.equal(lean.english,'Planche Lean');assert.equal(lean.assistance,'none');
 assert.ok(lean.criteria.some(x=>x.includes('הרגליים נשארות על הרצפה')));
 assert.equal(analysisFor(lean.id,{allowExperimental:true})?.experimental,true);
 assert.equal(approvedMedia(ANALYSIS_MEDIA[lean.id]).image,'./assets/anatomy/planche-lean.webp');
 assert.equal(approvedMedia(ANALYSIS_MEDIA.handstand).image,'./assets/anatomy/handstand-corrected.webp');
 const storage=memory();saveLibrarySelection(storage,lean.id);
 assert.equal(readLibrarySelection(storage).exerciseId,lean.id);
});
