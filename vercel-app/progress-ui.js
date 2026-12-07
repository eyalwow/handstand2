import { weekDays, weeklyTotals, totals, milestones, readSkillMarks, SKILL_PATHS, pathState } from "./skills-core.js";
import { readTraining, exerciseRecords } from "./workout-core.js";
import { athleteHistory } from "./analysis-history.js";
import { node, weekStrip, lineProgress } from "./hub-ui.js";

const $ = id => document.getElementById(id);
const shortDate = date => new Intl.DateTimeFormat("he-IL", { day: "numeric", month: "numeric" }).format(date);

// Best set of each of the last sessions, oldest first. Attempts arrive newest first.
function trend(record) {
  const values = record.attempts.slice(0, 8).map(attempt => attempt.best).reverse();
  const low = Math.min(...values), high = Math.max(...values);
  const points = values.map((value, index) =>
    (index / (values.length - 1) * 60 + 2).toFixed(1) + "," + (high === low ? 10 : 18 - (value - low) / (high - low) * 16).toFixed(1));
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 64 20");
  svg.setAttribute("class", "trend");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", "מגמה ב־" + values.length + " האימונים האחרונים: מ־" + values[0] + " ל־" + values.at(-1));
  const line = document.createElementNS(ns, "polyline");
  line.setAttribute("points", points.join(" "));
  svg.append(line);
  return svg;
}

function render() {
  let sessions = [], marks = { version: 1, done: {} }, problem = "";
  try { sessions = readTraining(localStorage).sessions; }
  catch { problem = "לא ניתן לקרוא את היסטוריית האימונים. הנתונים לא שונו."; }
  try { marks = readSkillMarks(localStorage); }
  catch { problem = "לא ניתן לקרוא את סימוני הסקילים. הנתונים לא שונו."; }
  $("progress-status").textContent = problem;

  const sum = totals(sessions);
  $("progress-totals").replaceChildren(...[[sum.sessions, "אימונים"], [sum.sets, "סטים"], [sum.minutes, "דקות"], [sum.exercises, "תרגילים שונים"]].map(([value, label]) => {
    const card = node("div", undefined, "total");
    card.append(node("strong", String(value)), node("span", label));
    return card;
  }));

  $("progress-week").replaceChildren(weekStrip(weekDays(sessions)));
  const weeks = weeklyTotals(sessions);
  const max = Math.max(1, ...weeks.map(week => week.total));
  $("progress-chart").replaceChildren(...(weeks.every(week => !week.total) ? [node("li", "אחרי שתשמרו אימון, כאן תראו כמה התאמנתם בכל שבוע.", "chart-empty muted")] : weeks.map(week => {
    const column = node("li");
    const bar = node("i");
    bar.style.height = (week.total ? Math.max(8, Math.round(week.total / max * 100)) : 2) + "%";
    if (!week.total) bar.className = "empty";
    column.append(node("b", String(week.total)), bar, node("span", shortDate(week.from)));
    column.setAttribute("aria-label", "שבוע שמתחיל ב־" + shortDate(week.from) + ": " + week.total + " אימונים");
    return column;
  })));

  const records = exerciseRecords(sessions);
  $("progress-records").replaceChildren(...(records.length ? records.slice(0, 8).map(record => {
    const row = node("li");
    const link = node("a", record.info.name);
    link.href = "./training.html?" + new URLSearchParams({ exercise: record.id });
    row.append(link);
    if (record.attempts.length > 1) row.append(trend(record));
    row.append(node("strong", record.best + " " + record.unit));
    return row;
  }) : [node("li", "תוצאות שתרשמו באימון יופיעו כאן.", "muted")]));

  $("progress-skills").replaceChildren(...SKILL_PATHS.map(skill => {
    const state = pathState(skill, marks);
    const link = node("a", undefined, "skill-row");
    link.href = "./skills.html?path=" + skill.id;
    link.append(node("strong", skill.title), node("span", state.doneCount + "/" + state.steps.length),
      lineProgress(state.doneCount, state.steps.length, state.doneCount + " מתוך " + state.steps.length));
    return link;
  }));

  $("progress-milestones").replaceChildren(...milestones(sessions, marks).map(item => {
    const card = node("li", undefined, item.earned ? "earned" : "");
    card.append(node("strong", item.title), node("span", item.earned ? "הושג" : item.value + " מתוך " + item.goal));
    return card;
  }));

  let attempts = 0;
  try { const history = athleteHistory(localStorage); attempts = Array.isArray(history) ? history.length : history?.entries?.length ?? 0; }
  catch { attempts = 0; }
  $("progress-analyses").textContent = attempts ? attempts + " ניתוחי וידאו שמורים במכשיר." : "עדיין אין ניתוחי וידאו שמורים.";
}

render();
window.addEventListener("pageshow", render);
window.addEventListener("storage", render);
