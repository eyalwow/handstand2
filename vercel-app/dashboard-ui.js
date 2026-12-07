import { t, intl, legacyText } from "./i18n.js";
import {generatePlan, GOALS, LEVELS, LIBRARY} from "./training-core.js";
import {readTraining, readWorkout, workoutSummary, exerciseRecords} from "./workout-core.js";

const byId = id => document.getElementById(id);

function renderWorkoutHome() {
  const date = new Date();
  byId('home-date').textContent = new Intl.DateTimeFormat(intl, {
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
    name.textContent = t("dashboard-ui.there-is-a-problem-with-the");
    meta.textContent = t("dashboard-ui.open-the-workout-to-check-the");
    action.href = './workout.html';
    action.textContent = t("dashboard-ui.opening-the-training");
    return;
  }

  const goal = GOALS.find(item => item.id === training?.goal) ?? GOALS[0];
  const level = LEVELS.find(item => item.id === training?.level) ?? LEVELS[0];
  const plan = generatePlan(goal.id, level.id);
  const day = plan.find(item => item.id === training?.day) ?? plan[0];
  const resume = active && !active.finishedAt;
  const needsSave = active?.finishedAt && training && !training.sessions.some(session => session?.id === active.id);
  const exercises = resume ? [active.exercises[active.currentExercise]] : day.list.slice(0, 3);
  label.textContent = resume ? t("dashboard-ui.active-training") : needsSave ? t("dashboard-ui.training-waiting-to-be-maintained") : t("dashboard-ui.next-training-in-the-program");
  name.textContent = resume || needsSave ? legacyText(active.name) : legacyText(day.name);
  meta.textContent = resume
    ? t("dashboard-ui.exercise-of-sets-completed", { p0: active.currentExercise + 1, p1: active.exercises.length, p2: workoutSummary(active).completedSets })
    : needsSave ? t("dashboard-ui.open-the-summary-to-keep-it")
    : t("dashboard-ui.exercises-2", { p0: legacyText(goal.label), p1: legacyText(level.label), p2: day.list.length });
  if (!needsSave) {
    for (const exercise of exercises) {
      const row = document.createElement('li');
      row.textContent = legacyText(LIBRARY[exercise.id].name);
      list.append(row);
    }
  }
  const params = new URLSearchParams({start:'1', goal:goal.id, level:level.id, day:day.id});
  action.href = resume || needsSave ? './workout.html' : './workout.html?' + params;
  action.textContent = resume ? t("dashboard-ui.resume-workout") : needsSave ? t("dashboard-ui.opening-the-training-summary") : t("dashboard-ui.start-of-training");

  const weekStart = new Date(date);
  weekStart.setHours(0, 0, 0, 0);
  weekStart.setDate(weekStart.getDate() - 6);
  const sessions = training?.sessions ?? [];
  const recent = sessions.filter(session => Date.parse(session?.date) >= +weekStart && Date.parse(session?.date) <= +date);
  const best = exerciseRecords(sessions).find(record => day.list.some(exercise => exercise.id === record.id));
  progress.textContent = !training ? t("dashboard-ui.history-is-not-currently-available")
    : recent.length ? t("dashboard-ui.in-the-last-seven-days", { p0: recent.length === 1 ? t("dashboard-ui.one-training-is-maintained") : t("dashboard-ui.trainings-preserved", { p0: recent.length }) })
    : t("dashboard-ui.practices-you-keep-will-show-up");
  if (best) {
    const detail = document.createElement('span');
    detail.className = 'home-best';
    detail.textContent = t("dashboard-ui.recorded-record-5", { p0: legacyText(best.info.name), p1: best.best, p2: legacyText(best.unit) });
    progress.append(detail);
  }
}
renderWorkoutHome();
for (const event of ['storage','hashchange','pageshow']) window.addEventListener(event, renderWorkoutHome);
