import {generatePlan, GOALS, LEVELS, LIBRARY} from "./training-core.js";
import {readTraining, readWorkout, workoutSummary, exerciseRecords} from "./workout-core.js";

const byId = id => document.getElementById(id);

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
    : 'אימונים שתשמרו יופיעו כאן.';
  if (best) {
    const detail = document.createElement('span');
    detail.className = 'home-best';
    detail.textContent = 'שיא מתועד · ' + best.info.name + ': ' + best.best + ' ' + best.unit;
    progress.append(detail);
  }
}
renderWorkoutHome();
for (const event of ['storage','hashchange','pageshow']) window.addEventListener(event, renderWorkoutHome);
