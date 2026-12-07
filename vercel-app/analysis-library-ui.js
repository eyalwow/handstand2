import {normalizeSearch} from './exercise-library.js';
import {exerciseEnglish,instructionsFor} from './analysis-copy.js';
import {ANALYSIS_CATALOG,exerciseById} from './analysis-catalog.js';
import {analysisFor,analysisAvailability,analysisAvailabilityLabel,variationsFor} from './analysis-registry.js';
export {variationsFor} from './analysis-registry.js';
import {analysisMediaFigure} from './analysis-media.js';
import {catalogArtwork} from './catalog-artwork.js';
import {presentationArtwork} from './presentation-artwork.js';
import {readLibrarySelection,saveLibrarySelection} from './library-state.js';
import {readVariationHistory} from './variation-history.js';
const $=id=>document.getElementById(id);
const node=(tag,text,className)=>{const n=document.createElement(tag);if(text)n.textContent=text;if(className)n.className=className;return n;};
export const availabilityLabel = x => analysisAvailabilityLabel(x.id);
export const catalogCountLabel = count => count === 1 ? 'תרגיל אחד' : `${count} תרגילים ומשפחות`;
export const catalogResultsLabel = (count, total, {query='', filter='skills'}={}) =>
  query || filter !== 'all'
    ? (count === 1 ? 'התאמה אחת' : `${count} התאמות`)
    : `${catalogCountLabel(count)} · ${total} אפשרויות בספרייה כולה`;
export function createAnalysisLibrary({onAnalyze,isBusy}){
  let selected='handstand',family='handstand',assistance='none';
  const notice=$('libraryNotice');
  const error=e=>{notice.hidden=false;notice.textContent=e.message || 'שמירת הבחירה אינה זמינה.';};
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
    content.append(node('span',x.difficulty,'library-difficulty'),node('strong',variation?x.variationLabel:x.name),node('span',exerciseEnglish(x),'library-english'),...(!variation?[node('span',analysisAvailability(x.id).status==='unavailable'?'הדרכת תרגיל':analysisAvailability(x.id).status==='experimental'?'חלון החזקה אפשרי':x.measurement,'library-measurement')]:[]),node('span',analysisAvailability(x.id).status==='experimental'?'ניסיוני · ללא ציון':availabilityLabel(x),'library-status'));
    if(variation){button.setAttribute('aria-pressed',String(x.id===selected));button.onclick=()=>{if(choose(x.id)){renderVariations();$('variationGrid').querySelector('[aria-pressed="true"]')?.focus({preventScroll:true});}};}
    else {content.append(node('span',variationsFor(x.id).length?'בחירת וריאציה ←':'הנחיות ופרטים ←','library-action'));button.onclick=()=>open(x);}
    const availability=analysisAvailability(x.id);button.dataset.availability=availability.status;
    button.append(content);return button;
  }
  function renderCatalog(){
    const query=normalizeSearch($('librarySearch').value),filter=$('libraryFilter').value;
    const bases=ANALYSIS_CATALOG.filter(x=>!x.variation || x.id==='handstand');
    const matches=bases.filter(x=>(!query || normalizeSearch([x.name,x.english,x.category,x.equipment,...variationsFor(x.id).flatMap(v=>[v.name,v.english])].filter(Boolean).join(' ')).includes(query)) &&
      (filter==='all'||(filter==='supported'?analysisAvailability(x.id).status!=='unavailable':filter==='training'?x.source==='training':x.source!=='training')));
    const sort=$('librarySort').value,order=['handstand','front-lever','planche','pull-up','muscle-up','dip','l-sit'];
    if(sort==='name')matches.sort((a,b)=>a.name.localeCompare(b.name,'he'));
    else if(sort==='available')matches.sort((a,b)=>Number(analysisAvailability(b.id).status!=='unavailable')-Number(analysisAvailability(a.id).status!=='unavailable'));
    else matches.sort((a,b)=>(order.indexOf(a.id)<0?99:order.indexOf(a.id))-(order.indexOf(b.id)<0?99:order.indexOf(b.id)));
    const groups=[['active','ניתוח זמין'],['experimental','בדיקה ניסיונית · ללא ציון'],['unavailable','ספריית תרגילים · הנחיות צילום']];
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
    $('variations-title').textContent=base.name;
    const hero=$('familyHero');hero.replaceChildren(presentationArtwork(selected),node('h2',base.name),node('p',base.english,'exercise-english'),node('p',analysisAvailability(selected).status==='experimental'?'בדיקה ניסיונית · ללא ציון':availabilityLabel(exerciseById(selected)),'family-availability'));
    hero.dataset.availability=analysisAvailability(family).status;
    const english=hero.querySelector('.exercise-english');english.dir='ltr';
    $('assistanceOptions').hidden=!all.some(x=>x.assistance==='band');
    for(const b of $('assistanceOptions').querySelectorAll('button'))b.setAttribute('aria-pressed',String(b.dataset.assistance===assistance));
    const list=all.filter(x=>(x.assistance||'none')===assistance);
    $('variationGrid').replaceChildren(...list.map(x=>card(x,true)));
    $('variationContinue').disabled=!list.some(x=>x.id===selected);
    $('selectedVariationName').textContent='נבחר: '+exerciseById(selected).variationLabel;
  }
  function renderGuide(){
    const x=exerciseById(selected),config=analysisFor(x.id,{allowExperimental:true});
    $('guide-title').textContent=config?'הנחיות צילום':'הדרכת תרגיל';
    const guide=$('guideView'),details=guide.querySelector('.guide-more');
    if(details.dataset.exercise!==x.id){
      details.open=!config;
      details.dataset.exercise=x.id;
    }
    $('guideChecklist').hidden=!config;
    guide.querySelector('.filming-complete').hidden=!config;
    $('guideSelection').textContent=x.name;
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
    $('guideDefinition').textContent=x.variation?x.definition||'':'';
    $('guideDefinition').hidden=!$('guideDefinition').textContent;
    $('guideAvailability').textContent=x.experimental?'ניסיוני · ללא ציון':availabilityLabel(x);
    $('guideFilming').textContent=x.filming;
    $('guideCriteria').replaceChildren(...x.criteria.map(text=>node('li',text)));
    $('guideLimit').textContent=x.id==='handstand'?'זמן ההחזקה ומדד הטכניקה מוצגים בנפרד. הניתוח מבוסס על היטל דו־ממדי ותלוי באיכות המעקב; המדד אינו ציון מאמן מכויל.':x.experimental?'בדיקה ניסיונית בלבד. מנח הווריאציה, האחיזה והיעדר תמיכה אינם מאומתים אוטומטית. אין ציון טכניקה.':'התרגיל זמין לתרגול לפי ההנחיות. ניתוח וידאו עדיין אינו זמין.';
    $('guideLimitDetail').hidden=true;
    if(x.experimental)$('guideLimit').textContent='בדיקה ניסיונית ללא ציון. אפשר להשוות את מנח הרגליים לבחירה לפי היטל הצילום. אחיזה, מגע וסיוע דורשים סקירת וידאו.';
    const button=$('guideAnalyze');button.disabled=!config;button.textContent=config?'להעלאת סרטון':'ניתוח עדיין לא זמין';
    $('guideHistory').textContent='היסטוריית הבחירה הזו';
    if(x.experimental){try{const h=readVariationHistory(localStorage,x.id);$('guideHistory').textContent=h.length?`${h.length} מדידות ניסיוניות בווריאציה זו. המדידה האחרונה: ${h[0].hold.seconds.toFixed(1)} שנ׳ — חלון אפשרי, ללא ציון.`:'אין עדיין מדידות לווריאציה זו.';}catch{$('guideHistory').textContent='קריאת ההיסטוריה אינה זמינה. הנתונים לא שונו.';}}
    else if(x.id!=='handstand')$('guideHistory').textContent='אין עדיין מדידות ניתוח לבחירה הזו. מדידות יופיעו כאן כשיהיה ניתוח זמין.';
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
