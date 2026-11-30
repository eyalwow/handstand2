import {athleteHistory} from "./analysis-history.js";
import {generatePlan, GOALS, LEVELS, LIBRARY} from "./training-core.js";
import {readTraining, readWorkout, workoutSummary, exerciseRecords} from "./workout-core.js";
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

function renderWorkoutHome() {
  const date = new Date();
  byId('home-date').textContent = new Intl.DateTimeFormat('he-IL', {
    weekday: 'long', day: 'numeric', month: 'long'
  }).format(date);

  const action = byId('home-workout-start');
  const list = byId('home-workout-exercises');
  const progress = byId('home-workout-progress');
  const label = byId('home-workout-label');
  const name = byId('home-workout-name');
  const meta = byId('home-workout-meta');
  list.replaceChildren();

  let training;
  let active;
  try { training = readTraining(localStorage); } catch { /* Keep other sections available. */ }
  try { active = readWorkout(localStorage); } catch {
    name.textContent = 'יש בעיה בקריאת האימון';
    meta.textContent = 'פתחו את האימון כדי לבדוק את המצב במכשיר.';
    action.href = './workout.html';
    action.textContent = 'פתיחת האימון';
    return;
  }

  const goal = GOALS.find(item => item.id === training?.goal) ?? GOALS[0];
  const level = LEVELS.find(item => item.id === training?.level) ?? LEVELS[0];
  const plan = generatePlan(goal.id, level.id);
  const day = plan.find(item => item.id === training?.day) ?? plan[0];
  const resume = active && !active.finishedAt;
  const needsSave = active?.finishedAt && training && !training.sessions.some(session => session?.id === active.id);
  const exercises = resume ? [active.exercises[active.currentExercise]] : day.list.slice(0, 3);
  label.textContent = resume ? 'אימון פעיל' : needsSave ? 'אימון שממתין לשמירה' : 'האימון הבא בתוכנית';
  name.textContent = resume || needsSave ? active.name : day.name;
  meta.textContent = resume
    ? 'תרגיל ' + (active.currentExercise + 1) + ' מתוך ' + active.exercises.length + ' · ' + workoutSummary(active).completedSets + ' סטים הושלמו'
    : needsSave ? 'פתחו את הסיכום כדי לשמור אותו בהיסטוריה.'
    : goal.label + ' · ' + level.label + ' · ' + day.list.length + ' תרגילים';
  if (!needsSave) {
    for (const exercise of exercises) {
      const row = document.createElement('li');
      row.textContent = LIBRARY[exercise.id].name;
      list.append(row);
    }
  }
  const params = new URLSearchParams({start:'1', goal:goal.id, level:level.id, day:day.id});
  action.href = resume || needsSave ? './workout.html' : './workout.html?' + params;
  action.textContent = resume ? 'המשך אימון' : needsSave ? 'פתיחת סיכום האימון' : 'התחלת האימון';

  const weekStart = new Date(date);
  weekStart.setHours(0, 0, 0, 0);
  weekStart.setDate(weekStart.getDate() - 6);
  const sessions = training?.sessions ?? [];
  const recent = sessions.filter(session => Date.parse(session?.date) >= +weekStart && Date.parse(session?.date) <= +date);
  const best = exerciseRecords(sessions).find(record => day.list.some(exercise => exercise.id === record.id));
  progress.textContent = !training ? 'ההיסטוריה אינה זמינה כרגע.'
    : recent.length ? (recent.length === 1 ? 'אימון אחד נשמר' : recent.length + ' אימונים נשמרו') + ' בשבעת הימים האחרונים.'
    : 'האימון הבא יופיע כאן לאחר שתשמרו אותו.';
  if (best) {
    const detail = document.createElement('span');
    detail.className = 'home-best';
    detail.textContent = 'שיא מתועד · ' + best.info.name + ': ' + best.best + ' ' + best.unit;
    progress.append(detail);
  }
}
renderWorkoutHome();
for (const event of ['storage','hashchange','pageshow']) window.addEventListener(event, renderWorkoutHome);
