import { exerciseName } from "./exercise-i18n.js";
import { exerciseById } from "./analysis-catalog.js";
import { t, intl } from "./i18n.js";
import {athleteHistory} from "./analysis-history.js";
const byId = id => document.getElementById(id);
const dateLabel = date => new Intl.DateTimeFormat(intl,{day:'numeric',month:'short',year:'numeric'}).format(new Date(date));
function renderHistory() {
 const recent=byId('home-analysis-history'),list=byId('history-list');
 recent.replaceChildren();list.replaceChildren();
 let entries, partial;
 try {
  ({entries,partial}=athleteHistory(localStorage));
  if(partial){const warning=document.createElement("p");warning.textContent=t("home-ui.some-history-is-not-available");list.append(warning);}
 } catch {
  recent.textContent=t("home-ui.history-cannot-be-read-on-this");
  list.textContent=t("home-ui.the-saved-data-is-currently-unavailable");
  return;
 }
 byId('recent-heading').textContent=partial&&!entries.length?t("home-ui.analysis-history"):entries.length?t("home-ui.your-latest-analysis"):t("home-ui.you-haven-t-analyzed-an-attempt");
 if(!entries.length){
  if(partial){recent.textContent=t("home-ui.all-measurements-cannot-be-read-on");return;}
  recent.textContent=t("home-ui.this-is-where-the-experiments-that");
  const empty=document.createElement('p');empty.className='empty-analysis';empty.textContent=t("home-ui.there-are-still-no-reserved-measurements");list.append(empty);return;
 }
 const row=entry=>{
  const item=document.createElement('article');item.className=entry.exerciseId==='handstand'?'history-entry':'history-entry observation';
  const info=document.createElement('div');
  const title=document.createElement('h3');title.textContent=entry.exerciseId==='handstand'?t("home-ui.handstand"):exerciseName(exerciseById(entry.exerciseId)) || entry.exerciseName;
  const date=document.createElement('time');date.dateTime=entry.date;date.textContent=dateLabel(entry.date);
  const score=document.createElement('strong');score.className='history-score';if(Number.isFinite(entry.hold?.seconds))score.textContent=t("home-ui.s-2", { p0: entry.hold.seconds.toFixed(1) });
  else {score.textContent=String(Math.round(entry.score));const scale=document.createElement('small');scale.textContent=' / 100';score.append(scale);}
  const image=document.createElement('img');image.src='./assets/catalog/handstand-corrected.webp';image.alt='';image.width=64;image.height=64;image.loading='lazy';
  info.append(title,date);if(entry.exerciseId==='handstand')item.append(image);item.append(info,score);
  const open=document.createElement('button');open.type='button';open.className='history-open';open.textContent=t("home-ui.open-measure-summary");open.setAttribute('data-attempt-id',entry.id);open.setAttribute('aria-haspopup','dialog');item.append(open);
  const note=document.createElement('p');note.className='history-storage-note';note.textContent=entry.validated===false?t("home-ui.experimental-observation-no-score"):t("home-ui.local-summary-no-video");item.append(note);

  return item;
 };
 recent.append(row(entries[0]));
 entries.forEach(entry=>list.append(row(entry)));
}
renderHistory();
for(const event of ['storage','hashchange','pageshow','analysis-saved']) window.addEventListener(event,renderHistory);
