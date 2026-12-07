import { exerciseName } from "./exercise-i18n.js";
import { t, intl } from "./i18n.js";
import {presentationArtwork as analysisMediaFigure} from './presentation-artwork.js';
import {readLibrarySelection} from './library-state.js';
import {readVariationHistory} from './variation-history.js';
import {ANALYSIS_CATALOG,exerciseById} from './analysis-catalog.js';
const host=document.getElementById('variationHistory'),filter=document.getElementById('variationHistoryFilter');
for(const exercise of ANALYSIS_CATALOG.filter(x=>x.experimental)){
  const option=document.createElement('option');option.value=exercise.id;option.textContent=exerciseName(exercise);filter.append(option);
}
try{const saved=readLibrarySelection(localStorage).exerciseId;if(exerciseById(saved)?.experimental)filter.value=saved;}catch{}
function render(){
 host.replaceChildren();
 try {
  const entries=readVariationHistory(localStorage,filter.value);
  if(!entries.length){host.textContent=t("variation-history-ui.there-are-no-experimental-measurements-in");return;}
  for(const entry of entries){
   const row=document.createElement('article');row.className='history-entry';
   row.textContent=t("variation-history-ui.possible-hold-s-experimental-and-unscored", { p0: exerciseName(exerciseById(entry.exerciseId)), p1: new Date(entry.date).toLocaleDateString(intl), p2: entry.hold.seconds.toFixed(1) });
   row.prepend(analysisMediaFigure(entry.exerciseId));
   const open=document.createElement('button');open.type='button';open.className='history-open';open.textContent=t("variation-history-ui.opening-the-experimental-measurement");open.dataset.attemptId=entry.id;open.setAttribute('aria-haspopup','dialog');row.append(open);
   host.append(row);
  }
 }catch{host.textContent=t("variation-history-ui.experimental-history-is-not-available-existing");}
}
filter.addEventListener('change',render);
for(const event of ['storage','hashchange','pageshow','analysis-saved'])window.addEventListener(event,render);
render();
