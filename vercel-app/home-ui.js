import {athleteHistory} from "./analysis-history.js";
const byId = id => document.getElementById(id);
const dateLabel = date => new Intl.DateTimeFormat('he-IL',{day:'numeric',month:'short',year:'numeric'}).format(new Date(date));
function renderHistory() {
 const recent=byId('home-analysis-history'),list=byId('history-list');
 recent.replaceChildren();list.replaceChildren();
 let entries, partial;
 try {
  ({entries,partial}=athleteHistory(localStorage));
  if(partial){const warning=document.createElement("p");warning.textContent="חלק מההיסטוריה אינו זמין.";list.append(warning);}
 } catch {
  recent.textContent='לא ניתן לקרוא את ההיסטוריה במכשיר הזה.';
  list.textContent='הנתונים השמורים לא זמינים כרגע. לא שינינו אותם. אפשר לנסות לפתוח מחדש את הדפדפן.';
  return;
 }
 byId('recent-heading').textContent=partial&&!entries.length?'היסטוריית הניתוחים':entries.length?'הניתוח האחרון שלך':'עוד לא ניתחת ניסיון';
 if(!entries.length){
  if(partial){recent.textContent='לא ניתן לקרוא את כל המדידות במכשיר הזה.';return;}
  recent.textContent='כאן יופיעו הניסיונות שניתחת.';
  const empty=document.createElement('p');empty.className='empty-analysis';empty.textContent='עדיין אין מדידות שמורות.';list.append(empty);return;
 }
 const row=entry=>{
  const item=document.createElement('article');item.className=entry.exerciseId==='handstand'?'history-entry':'history-entry observation';
  const info=document.createElement('div');
  const title=document.createElement('h3');title.textContent=entry.exerciseId==='handstand'?'עמידת ידיים':entry.exerciseName;
  const date=document.createElement('time');date.dateTime=entry.date;date.textContent=dateLabel(entry.date);
  const score=document.createElement('strong');score.className='history-score';if(Number.isFinite(entry.hold?.seconds))score.textContent=entry.hold.seconds.toFixed(1)+' שנ׳';
  else {score.textContent=String(Math.round(entry.score));const scale=document.createElement('small');scale.textContent=' / 100';score.append(scale);}
  const image=document.createElement('img');image.src='./assets/catalog/handstand-corrected.webp';image.alt='';image.width=64;image.height=64;image.loading='lazy';
  info.append(title,date);if(entry.exerciseId==='handstand')item.append(image);item.append(info,score);
  const open=document.createElement('button');open.type='button';open.className='history-open';open.textContent='פתיחת סיכום המדידה';open.setAttribute('data-attempt-id',entry.id);open.setAttribute('aria-haspopup','dialog');item.append(open);
  const note=document.createElement('p');note.className='history-storage-note';note.textContent=entry.validated===false?'תצפית ניסיונית · ללא ציון':'סיכום מקומי · ללא וידאו';item.append(note);

  return item;
 };
 recent.append(row(entries[0]));
 entries.forEach(entry=>list.append(row(entry)));
}
renderHistory();
for(const event of ['storage','hashchange','pageshow','analysis-saved']) window.addEventListener(event,renderHistory);
