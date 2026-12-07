import { exerciseName, filmingGuide, variationName } from "./exercise-i18n.js";
import { intl, legacyText, searchLabels, t } from "./i18n.js";
import {normalizeSearch} from './exercise-library.js';
import {exerciseEnglish,instructionsFor} from './analysis-copy.js';
import {ANALYSIS_CATALOG,exerciseById} from './analysis-catalog.js';
import {analysisFor,analysisAvailability,variationsFor} from './analysis-registry.js';
export {variationsFor} from './analysis-registry.js';
import {analysisMediaFigure} from './analysis-media.js';
import {catalogArtwork} from './catalog-artwork.js';
import {presentationArtwork} from './presentation-artwork.js';
import {readLibrarySelection,saveLibrarySelection} from './library-state.js';
import {readVariationHistory} from './variation-history.js';
const $=id=>document.getElementById(id);
const node=(tag,text,className)=>{const n=document.createElement(tag);if(text)n.textContent=text;if(className)n.className=className;return n;};
export function availabilityLabel(exercise) {
  const {status, count, hasVariations} = analysisAvailability(exercise.id);
  if (status === "active") return t("analysis-library-ui.analysis-available");
  if (status === "experimental") {
    return hasVariations
      ? t("analysis-library-ui.unscored-variations", {count})
      : t("analysis-library-ui.experimental-analysis-unscored");
  }
  return t("analysis-library-ui.analysis-unavailable");
}
export const catalogCountLabel = count => count === 1 ? t("analysis-library-ui.one-exercise") : t("analysis-library-ui.exercises-and-families", { p0: count });
export const catalogResultsLabel = (count, total, {query='', filter='skills'}={}) =>
  query || filter !== 'all'
    ? (count === 1 ? t("analysis-library-ui.one-match") : t("analysis-library-ui.matches", { p0: count }))
    : t("analysis-library-ui.options-in-the-full-library", { p0: catalogCountLabel(count), p1: total });
export function createAnalysisLibrary({onAnalyze,isBusy}){
  let selected='handstand',family='handstand',assistance='none';
  const notice=$('libraryNotice');
  const error=e=>{notice.hidden=false;notice.textContent=legacyText(e.message) || t("analysis-library-ui.could-not-save-the-exercise-selection");};
  try{selected=readLibrarySelection(localStorage).exerciseId;}catch(e){error(e);}
  const restored=exerciseById(selected);family=restored.variation?restored.familyId:restored.id;assistance=restored.assistance||'none';
  function choose(id){
    if(isBusy())return false;
    selected=id;try{saveLibrarySelection(localStorage,id);}catch(e){error(e);}return true;
  }
  function open(x){
    if(isBusy())return;
    if(variationsFor(x.id).length){family=x.id;assistance='none';
      if(exerciseById(selected).familyId===family)assistance=exerciseById(selected).assistance||'none';
      else choose(variationsFor(family)[0].id);
      location.hash='variations';renderVariations();
    }else{if(!choose(x.id))return;location.hash='guide';renderGuide();}
  }
  function card(x,variation=false){
    const button=node('button',null,'library-card');button.type='button';button.dataset.exercise=x.id;
    button.append(variation?analysisMediaFigure(x.id):catalogArtwork(x.id));
    const content=node('span',null,'library-card-content');
    content.append(node('span',legacyText(x.difficulty),'library-difficulty'),node('strong',variation?variationName(x):exerciseName(x)),node('span',exerciseEnglish(x),'library-english'),...(!variation?[node('span',analysisAvailability(x.id).status==='unavailable'?t("analysis-library-ui.exercise-guide"):x.experimental||x.id==='front-lever'?t("analysis-library-ui.possible-hold-window"):legacyText(x.measurement),'library-measurement')]:[]),node('span',analysisAvailability(x.id).status==='experimental'?t("analysis-library-ui.experimental-unscored"):availabilityLabel(x),'library-status'));
    if(variation){button.setAttribute('aria-pressed',String(x.id===selected));button.onclick=()=>{if(choose(x.id)){renderVariations();$('variationGrid').querySelector('[aria-pressed="true"]')?.focus({preventScroll:true});}};}
    else {content.append(node('span',variationsFor(x.id).length?t("analysis-library-ui.choose-variation"):t("analysis-library-ui.instructions-and-details"),'library-action'));button.onclick=()=>open(x);}
    const availability=analysisAvailability(x.id);button.dataset.availability=availability.status;
    button.append(content);return button;
  }
  function renderCatalog(){
    const query=normalizeSearch($('librarySearch').value),filter=$('libraryFilter').value;
    const bases=ANALYSIS_CATALOG.filter(x=>!x.variation || x.id==='handstand');
    const matches=bases.filter(x=>(!query || normalizeSearch([x.name,exerciseName(x),x.english,x.category,x.equipment,...variationsFor(x.id).flatMap(v=>[v.name,exerciseName(v),exerciseEnglish(v)])].filter(Boolean).map(searchLabels).join(' ')).includes(query)) &&
      (filter==='all'||(filter==='supported'?analysisAvailability(x.id).status!=='unavailable':filter==='training'?x.source==='training':x.source!=='training')));
    const sort=$('librarySort').value,order=['handstand','front-lever','planche','pull-up','muscle-up','dip','l-sit'];
    if(sort==='name')matches.sort((a,b)=>exerciseName(a).localeCompare(exerciseName(b),intl));
    else if(sort==='available')matches.sort((a,b)=>Number(analysisAvailability(b.id).status!=='unavailable')-Number(analysisAvailability(a.id).status!=='unavailable'));
    else matches.sort((a,b)=>(order.indexOf(a.id)<0?99:order.indexOf(a.id))-(order.indexOf(b.id)<0?99:order.indexOf(b.id)));
    const groups=[['active',t("analysis-library-ui.analysis-available")],['experimental',t("analysis-library-ui.experimental-analysis-unscored")],['unavailable',t("analysis-library-ui.exercise-library-filming-guides")]];
    $('catalogGrid').replaceChildren();
    for(const [status,title] of groups){
      const items=matches.filter(x=>analysisAvailability(x.id).status===status);
      if(items.length)$('catalogGrid').append(node('h2',title,'catalog-group-title'),...items.map(x=>card(x)));
    }
    $('catalogCount').textContent=catalogResultsLabel(matches.length,ANALYSIS_CATALOG.length,{query,filter});
    $('catalogEmpty').hidden=matches.length>0;
  }
  function renderVariations(){
    const all=variationsFor(family);
    if(!all.length){location.hash='guide';return;}
    const base=exerciseById(family);
    $('variations-title').textContent=exerciseName(base);
    const hero=$('familyHero');hero.replaceChildren(presentationArtwork(selected),node('h2',exerciseName(base)),node('p',base.english,'exercise-english'),node('p',analysisAvailability(selected).status==='experimental'?t("analysis-library-ui.experimental-analysis-unscored"):availabilityLabel(exerciseById(selected)),'family-availability'));
    hero.dataset.availability=analysisAvailability(family).status;
    const english=hero.querySelector('.exercise-english');english.dir='ltr';
    $('assistanceOptions').hidden=!all.some(x=>x.assistance==='band');
    for(const b of $('assistanceOptions').querySelectorAll('button'))b.setAttribute('aria-pressed',String(b.dataset.assistance===assistance));
    const list=all.filter(x=>(x.assistance||'none')===assistance);
    $('variationGrid').replaceChildren(...list.map(x=>card(x,true)));
    $('variationContinue').disabled=!list.some(x=>x.id===selected);
    $('selectedVariationName').textContent=t("analysis-library-ui.selected-2", { p0: variationName(exerciseById(selected)) });
  }
  function renderGuide(){
    const x=exerciseById(selected),config=analysisFor(x.id,{allowExperimental:true});
    $('guide-title').textContent=config?t("analysis-library-ui.filming-guide"):t("analysis-library-ui.exercise-guide");
    const guide=$('guideView'),details=guide.querySelector('.guide-more');
    if(details.dataset.exercise!==x.id){
      details.open=!config;
      details.dataset.exercise=x.id;
    }
    $('guideChecklist').hidden=!config;
    guide.querySelector('.filming-complete').hidden=!config;
    $('guideSelection').textContent=exerciseName(x);
    $('guideSelection').href=variationsFor(x.familyId).length?'#variations':'#catalog';
    if($('guideChecklist').dataset.checklistExercise!==x.id){
      for(const checkbox of $('guideChecklist').querySelectorAll('input'))checkbox.checked=false;
      $('guideChecklist').dataset.checklistExercise=x.id;
    }
    $('guideWorkout').hidden=x.id!=='planche-lean';
    $('guideEnglish').textContent=exerciseEnglish(x);
    $('guideInstructions').replaceChildren(...instructionsFor(x).map(text=>node('li',text)));
    $('guideBack').href=variationsFor(x.familyId).length?'#variations':'#catalog';
    $('guideArtwork').replaceChildren(presentationArtwork(x.id));
    $('guideView').dataset.availability=analysisAvailability(x.id).status;
    $('guideDefinition').textContent=x.variation?legacyText(x.definition)||'':'';
    $('guideDefinition').hidden=!$('guideDefinition').textContent;
    $('guideAvailability').textContent=x.experimental?t("analysis-library-ui.experimental-unscored"):availabilityLabel(x);
    $('guideFilming').textContent=filmingGuide(x);
    $('guideCriteria').replaceChildren(...x.criteria.map(text=>node('li',legacyText(text))));
    $('guideLimit').textContent=x.id==='handstand'?t("analysis-library-ui.hold-time-and-technique-are-reported"):x.experimental?t("analysis-library-ui.experimental-analysis-only-it-cannot-verify"):t("analysis-library-ui.use-the-exercise-guide-to-practice");
    $('guideLimitDetail').hidden=true;
    if(x.experimental)$('guideLimit').textContent=t("analysis-library-ui.experimental-and-unscored-the-analysis-cannot");
    const button=$('guideAnalyze');button.disabled=!config;button.textContent=config?t("analysis-library-ui.upload-a-video"):t("analysis-library-ui.analysis-unavailable");
    $('guideHistory').textContent=t("analysis-library-ui.history-for-this-exercise");
    if(x.experimental){try{const h=readVariationHistory(localStorage,x.id);$('guideHistory').textContent=h.length?t("analysis-library-ui.experimental-measurements-latest-observed-window-s", { p0: h.length, p1: h[0].hold.seconds.toFixed(1) }):t("analysis-library-ui.no-measurements-for-this-variation-yet");}catch{$('guideHistory').textContent=t("analysis-library-ui.could-not-read-history-your-saved");}}
    else if(x.id!=='handstand')$('guideHistory').textContent=t("analysis-library-ui.measurements-will-appear-here-when-analysis");
    $('guideHistoryLink').hidden=x.id!=='handstand'&&!x.experimental;
    $('guideHistoryLink').onclick=()=>{if(x.experimental){document.querySelector('.experimental-history').open=true;$('variationHistoryFilter').value=x.id;$('variationHistoryFilter').dispatchEvent(new Event('change'));}};
    button.onclick=()=>{if(config&&!isBusy()){onAnalyze(x.id);location.hash='analyze';}};
  }
  $('librarySearch').addEventListener('input',renderCatalog);$('libraryFilter').addEventListener('change',renderCatalog);$('librarySort').addEventListener('change',renderCatalog);
  for(const b of $('assistanceOptions').querySelectorAll('button'))b.onclick=()=>{
    assistance=b.dataset.assistance;
    const old=exerciseById(selected),next=variationsFor(family).find(x=>x.assistance===assistance&&x.baseVariation===old.baseVariation);
    if(next)choose(next.id);renderVariations();
    $('assistanceOptions').querySelector(`[data-assistance="${assistance}"]`)?.focus({preventScroll:true});
  };
  const actionbar=$('variationActionbar');
  if(typeof ResizeObserver!=='undefined')new ResizeObserver(()=>{
    const height=actionbar.getBoundingClientRect().height;
    if(height>0)document.documentElement.style.setProperty('--variation-action-height',`${height}px`);
  }).observe(actionbar,{box:'border-box'}); // Safe-area padding changes the border box, even when text height is unchanged.
  $('variationContinue').onclick=()=>{location.hash='guide';renderGuide();};
  renderCatalog();renderGuide();
  return {sync(id){if(!choose(id))return;const x=exerciseById(id);family=x.variation?x.familyId:x.id;assistance=x.assistance||'none';},render(screen){if(screen==='catalog')renderCatalog();if(screen==='variations')renderVariations();if(screen==='guide')renderGuide();}};
}
