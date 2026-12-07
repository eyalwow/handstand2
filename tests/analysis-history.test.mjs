import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {athleteHistory} from '../vercel-app/analysis-history.js';
import { t, intl } from '../vercel-app/i18n.js';
import { exerciseName } from '../vercel-app/exercise-i18n.js';
import { exerciseById } from '../vercel-app/analysis-catalog.js';
const code=readFileSync(new URL('../vercel-app/home-ui.js',import.meta.url),'utf8').replace(/^import .*;\r?\n/gm,"");
function openHistory(raw){
 const nodes={};class Element{constructor(){this.children=[];this.textContent=''}replaceChildren(){this.children=[];this.textContent=''}append(...items){this.children.push(...items)}setAttribute(){}}
 const text=node=>node.textContent+node.children.map(text).join(' ');
 let writes=0;const storage={getItem:key=>key==="handstand-lab-analyses-v1"?raw:null,setItem(){writes++},removeItem(){writes++}};
 runInNewContext(code,{athleteHistory,t,intl,exerciseName,exerciseById,document:{getElementById:id=>nodes[id]??=(new Element()),createElement:()=>new Element()},localStorage:storage,window:{addEventListener(){}},Intl,Date});
 return {recent:text(nodes['home-analysis-history']),history:text(nodes['history-list']),writes};
}
test('fresh and corrupt analysis history never seeds or overwrites user storage',()=>{
 for(const raw of [null,'broken','{}']){const result=openHistory(raw);assert.equal(result.writes,0);assert.doesNotMatch(result.history,/100/);}
});
test('analysis history excludes invalid scores and does not claim progress without capture metadata',()=>{
 const entries=[{date:'2026-10-01',score:71,model:'v2-hold'},{date:'2026-10-02',score:76,model:'v2-hold'},{date:'2026-10-03',score:999,model:'v2-hold'}];
 const result=openHistory(JSON.stringify(entries));assert.match(result.recent,/76 \/ 100/);assert.doesNotMatch(result.recent,/\+5/);assert.doesNotMatch(result.history,/999/);assert.equal(result.writes,0);
 entries[1].model='v2-entry-hold';assert.doesNotMatch(openHistory(JSON.stringify(entries)).recent,/\+5/);
 entries[1].model='v3-fixed-hold';assert.match(openHistory(JSON.stringify(entries)).recent,/76 \/ 100/);assert.doesNotMatch(openHistory(JSON.stringify(entries)).recent,/\+5/);
 entries[0].model='v3-fixed-hold';assert.doesNotMatch(openHistory(JSON.stringify(entries)).recent,/\+5/);
});

test('a failed write can be retried by ID, preserving corrupt and legacy source rows',async()=>{
 const {saveAttempt,ANALYSIS_HISTORY_KEY}=await import('../vercel-app/analysis-history.js');
 const {VARIATION_HISTORY_KEY}=await import('../vercel-app/variation-history.js');
 const legacy={model:'v2-hold',date:'2026-01-01',score:75};
 const source=[null,{future:42},legacy];
 const observation={model:'front-lever-observation-v1',date:'2026-01-03',exerciseId:'front-lever-tuck',validated:false,hold:{seconds:2}};
 const values=new Map([[ANALYSIS_HISTORY_KEY,JSON.stringify(source)],[VARIATION_HISTORY_KEY,JSON.stringify([null,observation])]]);
 let full=true;
 const storage={getItem:k=>values.get(k),setItem:(k,v)=>{if(full)throw Error('quota');values.set(k,v)}};
 const timed={id:'attempt',exerciseId:'handstand',variation:'standard',model:'handstand-v4-observed',date:'2026-01-02',hold:{seconds:2.7}};
 assert.throws(()=>saveAttempt(storage,timed));assert.deepEqual(JSON.parse(values.get(ANALYSIS_HISTORY_KEY)),source);
 full=false;saveAttempt(storage,timed);saveAttempt(storage,timed);
 assert.deepEqual(JSON.parse(values.get(ANALYSIS_HISTORY_KEY)),[...source,timed]);
 const {entries}=athleteHistory(storage);
 assert.deepEqual(entries.map(e=>e.exerciseId),['front-lever-tuck','handstand','handstand']);
 assert.equal(entries[1].score,undefined);assert.equal(entries[2].hold,undefined);
 values.set(ANALYSIS_HISTORY_KEY,'invalid');
 assert.equal(athleteHistory(storage).entries[0].id,entries[0].id);assert(athleteHistory(storage).partial);
 assert.throws(()=>saveAttempt(storage,timed));assert.equal(values.get(ANALYSIS_HISTORY_KEY),'invalid');
});
