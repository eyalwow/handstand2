import { t, intl, legacyText, dir, searchLabels } from "./i18n.js";
import {exerciseSteps,planGuides} from "./exercise-steps.js";
import {progressionFor} from "./exercise-progressions.js";
import {fitnessFigure,FITNESS_ART} from "./fitness-art.js";
import {anatomySlugs,illustrationSlugs,schematicExerciseIds} from "./exercise-media.js";
import {createSchematic} from "./workout-media.js";
import { GOALS, LEVELS, LIBRARY, generatePlan } from "./training-core.js";
import { CATEGORIES, EXERCISES, FILTER_LEVELS, normalizeSearch, searchExercises } from "./exercise-library.js";
import { ACTIVE_KEY, TRAINING_KEY, readWorkout, readTraining, exerciseRecords } from "./workout-core.js";

const KEY = TRAINING_KEY;
const SCORE_KEY = "handstand-lab-analyses-v1";
const byId = id => document.getElementById(id);
const dateFormatter = new Intl.DateTimeFormat(intl, {day:"numeric", month:"long", year:"numeric"});
let data = {goal:"handstand", level:"beginner", day:"A", sessions:[]};
let storageWritable = true;
let workoutAvailability = "available";
const selected = new Set();
const customSelected = new Set();
const DRAFT_KEY = "movalyt-custom-workout-draft-v1";
const customName = byId("custom-workout-name");
const defaultCustomName = "האימון האישי שלי";
customName.placeholder = legacyText(defaultCustomName);
function restoreCustomDraft() {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    const draft = raw === null ? {name:"", exercises:[]} : JSON.parse(raw);
    if (!draft || typeof draft.name !== "string" || !Array.isArray(draft.exercises)) return;
    const exercises = draft.exercises.filter(id => typeof id === "string" && Object.hasOwn(LIBRARY,id));
    customSelected.clear();
    for (const id of [...new Set(exercises)].slice(0,8)) customSelected.add(id);
    customName.value = draft.name === defaultCustomName ? "" : draft.name.slice(0,48);
  } catch { /* A storage error should not stop the builder. */ }
}
function saveCustomDraft() {
  try {
    localStorage.setItem(DRAFT_KEY, JSON.stringify({name:customName.value.slice(0,48), exercises:[...customSelected]}));
  } catch {
    byId("custom-draft-status").textContent = t("training-ui.the-training-draft-was-not-saved");
    return;
  }
  byId("custom-draft-status").textContent = "";
}
restoreCustomDraft();
const selectedKey = id => [data.goal, data.level, data.day, id].join(":");
try {
  const raw = localStorage.getItem(KEY);
  if (raw) {
    const saved = JSON.parse(raw);
    if (!saved || typeof saved !== "object" || !Array.isArray(saved.sessions)) throw new Error("invalid training data");
    data.sessions = saved.sessions;
    if (GOALS.some(item => item.id === saved.goal)) data.goal = saved.goal;
    if (LEVELS.some(item => item.id === saved.level)) data.level = saved.level;
    if (["A","B","C"].includes(saved.day)) data.day = saved.day;
  }
} catch {
  storageWritable = false;
  byId("save-status").textContent = t("training-ui.the-information-in-the-browser-cannot");
}
function withTrainingLock(fn) {
  return navigator.locks ? navigator.locks.request("handstand-lab-training-storage",fn) : Promise.resolve().then(fn);
}
function persist(record) {
  if (!storageWritable) return false;
  try {
    const latest = readTraining(localStorage);
    const next = {...latest,goal:data.goal,level:data.level,day:data.day,
      sessions:record ? [...latest.sessions,record] : latest.sessions};
    localStorage.setItem(KEY,JSON.stringify(next));
    data.sessions = next.sessions;
    return true;
  } catch {
    byId("save-status").textContent = t("training-ui.we-were-unable-to-save-in");
    return false;
  }
}
function renderWorkoutLink() {
  const link = byId("start-workout");
  workoutAvailability = "available";
  link.href = "./workout.html?" + new URLSearchParams({start:"1",goal:data.goal,level:data.level,day:data.day}).toString();
  link.textContent = t("training-ui.start-workout");
  byId("launch-workout-description").textContent = t("training-ui.progress-is-saved-on-the-device-2", { p0: legacyText(generatePlan(data.goal,data.level).find(item=>item.id===data.day)?.name) || t("training-ui.your-plan") });
  try {
    const active = readWorkout(localStorage);
    if (active && !active.finishedAt) {
      workoutAvailability = "active";
      link.href = "./workout.html";
      link.textContent = t("training-ui.continued-saved-training");
      byId("launch-workout-description").textContent = t("training-ui.training-you-have-started-and-have", { p0: legacyText(active.name) });
    }
  } catch {
    workoutAvailability = "unknown";
    byId("launch-workout-description").textContent = t("training-ui.unable-to-check-saved-training-open");
  }
  updateCustomWorkout();
}
function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = legacyText(text);
  if (className) node.className = className;
  return node;
}
function fillSelect(id, options, value) {
  const select = byId(id);
  for (const item of options) {
    const option = element("option", item.label);
    option.value = item.id;
    select.append(option);
  }
  select.value = value;
}
function updateCustomWorkout(focusId, direction) {
  const count = customSelected.size;
  const order = [...customSelected].map(id => legacyText(LIBRARY[id].name));
  const countLabel = byId("custom-selection-count");
  countLabel.textContent = count ? t("training-ui.out-of-8-exercises-execution-order", { p0: count, p1: order.join(dir === "rtl" ? " ← " : " → ") }) : t("training-ui.select-at-least-one-exercise-to");
  renderCustomOrder(focusId, direction);
  for (const checkbox of byId("custom-exercises").querySelectorAll("input[type=checkbox]")) {
    checkbox.disabled = workoutAvailability !== "available" || (!checkbox.checked && count >= 8);
  }
  const start = byId("start-custom-workout");
  start.disabled = count === 0 || workoutAvailability !== "available";
  byId("custom-workout-status").textContent = workoutAvailability === "active"
    ? t("training-ui.have-an-active-workout-continue-it")
    : workoutAvailability === "unknown" ? t("training-ui.the-saved-training-cannot-be-read") : "";
}
function renderCustomOrder(focusId, direction) {
  const list=byId("custom-workout-order");
  list.replaceChildren();
  const ids=[...customSelected];
  ids.forEach((id,index)=>{
    const row=element("li",undefined,"custom-order-item");
    row.append(element("strong",LIBRARY[id].name));
    const controls=element("div",undefined,"custom-order-controls");
    const up=element("button","↑");
    up.type="button";
    up.disabled=index===0;
    up.setAttribute("aria-label",t("training-ui.move-up-in-training-order", { p0: legacyText(LIBRARY[id].name) }));
    up.addEventListener("click",()=>moveCustomExercise(id,-1));
    const down=element("button","↓");
    down.type="button";
    down.disabled=index===ids.length-1;
    down.setAttribute("aria-label",t("training-ui.move-down-in-training-order", { p0: legacyText(LIBRARY[id].name) }));
    down.addEventListener("click",()=>moveCustomExercise(id,1));
    const remove = element("button","×");
    remove.type = "button";
    remove.setAttribute("aria-label",t("training-ui.removing-from-personal-training", { p0: legacyText(LIBRARY[id].name) }));
    remove.addEventListener("click", () => {
      customSelected.delete(id);
      saveCustomDraft();
      renderCustomExercises();
      const order = byId("custom-workout-order");
      const neighbor = order.children[Math.min(index, order.children.length - 1)];
      const target = neighbor?.querySelector("button:last-child") ?? byId("custom-workout-title");
      target.focus({preventScroll:true});
    });
    controls.append(up,down,remove);
    row.append(controls);
    list.append(row);
    if (id === focusId) {
      const preferred = direction < 0 ? up : down;
      (preferred.disabled ? (direction < 0 ? down : up) : preferred).focus();
    }
  });
}
function moveCustomExercise(id,direction) {
  const order=[...customSelected];
  const index=order.indexOf(id);
  const target=index+direction;
  if(index<0||target<0||target>=order.length)return;
  [order[index],order[target]]=[order[target],order[index]];
  customSelected.clear();
  for(const selectedId of order)customSelected.add(selectedId);
  saveCustomDraft();
  updateCustomWorkout(id, direction);
}
function renderCustomExercises() {
  const list = byId("custom-exercises");
  const query=normalizeSearch(byId("custom-exercise-search").value);
  const matches=Object.entries(LIBRARY).filter(([,exercise])=>!query||normalizeSearch([exercise.name,exercise.equipment,exercise.tip].map(searchLabels).join(" ")).includes(query));
  list.replaceChildren();
  if(!matches.length)list.append(element("p",t("training-ui.no-suitable-exercises-were-found-try"),"empty"));
  for (const [id, exercise] of matches) {
    const row = element("div", undefined, "exercise custom-exercise");
    const input = document.createElement("input");
    input.type = "checkbox";
    input.id = "custom-exercise-" + id;
    input.checked = customSelected.has(id);
    input.setAttribute("aria-label", t("training-ui.adding-to-personal-training", { p0: legacyText(exercise.name) }));
    const label = document.createElement("label");
    label.htmlFor = input.id;
    label.append(element("strong", exercise.name), element("span", legacyText(exercise.equipment) + " · " + legacyText(exercise.tip), "tip"));
    input.addEventListener("change", () => {
      if (input.checked && customSelected.size < 8) customSelected.add(id);
      else customSelected.delete(id);
      saveCustomDraft();
      updateCustomWorkout();
    });
    row.append(input,label);
    list.append(row);
  }
  updateCustomWorkout();
}
fillSelect("goal", GOALS, data.goal);
fillSelect("level", LEVELS, data.level);
customName.addEventListener("input", saveCustomDraft);
byId("custom-exercise-search").addEventListener("input",renderCustomExercises);
for (const id of ["goal", "level"]) byId(id).addEventListener("change", async event => {
  data[id] = event.target.value;
  await withTrainingLock(() => persist());
  renderPlan();
});
byId("start-custom-workout").addEventListener("click", () => {
  if (workoutAvailability !== "available" || !customSelected.size) return;
  const params = new URLSearchParams({start:"1",goal:data.goal,level:data.level,day:data.day,
    name:customName.value.trim().slice(0,48)});
  for (const id of customSelected) params.append("exercise", id);
  window.location.href = "./workout.html?" + params.toString();
});
renderCustomExercises();
function renderPlan() {
  const plan = generatePlan(data.goal, data.level);
  const day = plan.find(item => item.id === data.day) || plan[0];
  const tabs = byId("day-tabs");
  tabs.replaceChildren();
  for (const item of plan) {
    const button = element("button", t("training-ui.training-2", { p0: item.id }));
    button.type = "button";
    button.setAttribute("aria-pressed", String(item.id === day.id));
    button.addEventListener("click", async () => {
      data.day = item.id;
      await withTrainingLock(() => persist());
      renderPlan();
    });
    tabs.append(button);
  }
  renderWorkoutLink();
  byId("workout-title").textContent = legacyText(day.name);
  byId("workout-focus").textContent = legacyText(day.focus);
  const list = byId("exercises");
  list.replaceChildren();
  for (const [index, prescription] of day.list.entries()) {
    const exercise = LIBRARY[prescription.id];
    if (!exercise) continue;
    const row = element("div", undefined, "exercise");
    const input = document.createElement("input");
    input.type = "checkbox";
    input.id = "exercise-" + index;
    input.value = prescription.id;
    const key = selectedKey(prescription.id);
    input.checked = selected.has(key);
    input.addEventListener("change", () => input.checked ? selected.add(key) : selected.delete(key));
    const label = document.createElement("label");
    label.htmlFor = input.id;
    label.append(
      element("strong", exercise.name),
      element("span", t("training-ui.sets-rest-seconds-2", { p0: prescription.sets, p1: legacyText(prescription.target), p2: prescription.rest, p3: legacyText(exercise.equipment) }), "prescription"),
      element("span", exercise.tip, "tip")
    );
    const body = element("div", undefined, "exercise-body");
    body.append(label);
    row.append(input, body);
    list.append(row);
  }
}
function validSessions() {
  return data.sessions.filter(item => item && typeof item === "object" && Number.isFinite(Date.parse(item.date)) && typeof item.name === "string" && Array.isArray(item.exercises) && item.exercises.every(id => typeof id === "string" && Object.hasOwn(LIBRARY,id)));
}
function renderProgress() {
  const sessions = validSessions().slice().sort((a,b) => Date.parse(b.date)-Date.parse(a.date));
  const today = new Date();
  today.setHours(0,0,0,0);
  const dayKey = date => [date.getFullYear(),String(date.getMonth()+1).padStart(2,"0"),String(date.getDate()).padStart(2,"0")].join("-");
  const weekStart = new Date(today);
  weekStart.setDate(weekStart.getDate()-6);
  const firstWeekDay = dayKey(weekStart);
  const lastWeekDay = dayKey(today);
  const dailyCounts = new Map();
  for (const session of sessions) {
    const key = dayKey(new Date(session.date));
    if (key >= firstWeekDay && key <= lastWeekDay) dailyCounts.set(key,(dailyCounts.get(key) || 0)+1);
  }
  const week = Array.from({length:7},(_,index) => {
    const date = new Date(weekStart);
    date.setDate(weekStart.getDate()+index);
    return {date,key:dayKey(date),count:dailyCounts.get(dayKey(date)) || 0};
  });
  const maxDailyCount = Math.max(1,...week.map(day=>day.count));
  const weekChart = byId("weekly-activity");
  weekChart.replaceChildren();
  const weekdayFormat = new Intl.DateTimeFormat(intl,{weekday:"short"});
  const fullDateFormat = new Intl.DateTimeFormat(intl,{dateStyle:"full"});
  for (const day of week) {
    const item = element("div",undefined,"activity-day");
    item.setAttribute("role","listitem");
    item.setAttribute("aria-label",fullDateFormat.format(day.date)+": "+(day.count === 1 ? t("training-ui.one-training-is-maintained") : t("training-ui.trainings-preserved", { p0: day.count })));
    const track = element("span",undefined,"activity-track");
    track.setAttribute("aria-hidden","true");
    const intensity = day.count ? Math.max(1,Math.ceil(day.count/maxDailyCount*4)) : 0;
    track.append(element("span",undefined,"activity-bar activity-bar--"+intensity));
    item.append(element("span",weekdayFormat.format(day.date)),track,element("span",String(day.count),"activity-count"));
    weekChart.append(item);
  }
  const weeklyTotal = week.reduce((sum,day)=>sum+day.count,0);
  byId("weekly-activity-summary").textContent = weeklyTotal
    ? t("training-ui.this-week-you-can-see-on", { p0: weeklyTotal === 1 ? t("training-ui.one-training-is-maintained") : t("training-ui.trainings-preserved", { p0: weeklyTotal }) })
    : t("training-ui.there-s-still-no-reserved-training");
  const metrics = [
    [sessions.length, t("training-ui.trainings-saved")],
    [weeklyTotal, t("training-ui.in-the-last-seven-days")],
    [sessions.reduce((sum,s) => sum + s.exercises.length, 0), t("training-ui.exercises-performed")]
  ];
  const stats = byId("stats");
  stats.replaceChildren();
  for (const [number, label] of metrics) {
    const card = element("div", undefined, "stat");
    card.append(element("strong", String(number)), element("span", label));
    stats.append(card);
  }
  renderExerciseProgress(sessions);
  const history = byId("history");
  history.replaceChildren();
  if (!sessions.length) {
    const empty = element("div",undefined,"history-empty-state");
    const illustration = element("img");
    illustration.src = "./assets/illustrations/training-log-empty.svg";
    illustration.alt = "";
    illustration.width = 220;
    illustration.height = 120;
    illustration.decoding = "async";
    empty.append(illustration,element("p", t("training-ui.when-you-save-practice-it-will"), "empty"));
    history.append(empty);
  }
  for (const session of sessions) {
    const item = element("article", undefined, "history-item");
    item.append(element("strong", legacyText(session.name) + " · " + dateFormatter.format(new Date(session.date))));
    item.append(element("p", session.exercises.map(id => legacyText(LIBRARY[id].name)).join(" · ")));
    if (Array.isArray(session.setResults)) {
      const sets = session.setResults.filter(ex => ex && Number.isInteger(ex.completedSets) && ex.completedSets >= 0).reduce((sum,ex) => sum + ex.completedSets,0);
      item.append(element("p",t("training-ui.sets-completed-2", { p0: sets, p1: Number.isFinite(session.minutes) ? (" " + t("training-ui.min", { p0: session.minutes })) : "" })));
      const measured = session.setResults.flatMap(ex => {
        if (!ex || !Object.hasOwn(LIBRARY,ex.id) || !Array.isArray(ex.values)) return [];
        const knownLabels = [t("training-ui.seconds-2"),t("training-ui.repetitions"),t("training-ui.seconds-on-each-side"),t("training-ui.rehearsals-per-foot")];
        const unit = knownLabels.includes(legacyText(ex.unitLabel)) ? legacyText(ex.unitLabel) :
          ex.unit === "sec" ? (LIBRARY[ex.id].perSide ? t("training-ui.seconds-on-each-side") : t("training-ui.seconds-2")) :
          ex.unit === "reps" ? (LIBRARY[ex.id].perSide ? t("training-ui.rehearsals-per-foot") : t("training-ui.repetitions")) : null;
        if (!unit) return [];
        const results = ex.values.map((value,index) => Number.isInteger(value) && value >= 1 && value <= 1000 ? t("training-ui.set-5", { p0: index+1, p1: value, p2: unit }) : null).filter(Boolean);
        return results.length ? [legacyText(LIBRARY[ex.id].name) + ": " + results.join(", ")] : [];
      });
      if (measured.length) {
        const details = element("details",undefined,"history-measurements");
        details.append(element("summary",t("training-ui.results-by-set")));
        for (const result of measured) details.append(element("p",result));
        item.append(details);
      }
    }
    history.append(item);
  }
  renderAnalysisProgress();
}
function renderExerciseProgress(sessions) {
  const area=byId("exercise-progress");
  area.replaceChildren();
  const records = exerciseRecords(sessions);
  if (!records.length) {
    area.append(element("p",t("training-ui.when-you-enter-repetitions-or-seconds"),"empty"));
    return;
  }
  for (const record of records) {
    const {attempts} = record;
    const unit = legacyText(record.unit);
    const item=element("article",undefined,"exercise-progress-item");
    item.append(element("strong",record.info.name));
    item.append(element("p",t("training-ui.last-practice-with-measurement-highest-value-3", { p0: record.latest, p1: unit, p2: record.best, p3: unit })));
    item.append(element("p",attempts.length+" "+(attempts.length===1?t("training-ui.training-with-measurement"):t("training-ui.training-with-measurement-2"))+" · "+dateFormatter.format(new Date(attempts[0].date)),"exercise-progress-date"));
    if (attempts.length > 1) {
      const details = element("details", undefined, "exercise-record-history");
      details.append(element("summary", t("training-ui.the-last-measurements")));
      const list = element("ol");
      for (const attempt of attempts.slice(0, 6)) {
        list.append(element("li", dateFormatter.format(new Date(attempt.date)) + " · " + attempt.best + " " + unit));
      }
      details.append(list);
      item.append(details);
    }
    area.append(item);
  }
}
function renderAnalysisProgress() {
  const area = byId("analysis-progress");
  area.replaceChildren(element("strong", t("training-ui.my-handstand")));
  let entries = [];
  try {
    const raw = JSON.parse(localStorage.getItem(SCORE_KEY) || "[]");
    if (Array.isArray(raw)) entries = raw.filter(x => x && typeof x.model === "string" && Number.isFinite(x.score) && x.score >= 0 && x.score <= 100 && Number.isFinite(Date.parse(x.date))).sort((a,b) => Date.parse(a.date)-Date.parse(b.date));
  } catch { /* The rest of the page remains available. */ }
  if (!entries.length) {
    area.append(element("span", t("training-ui.appropriate-surgeries-will-be-kept-here")));
    return;
  }
  const latest = entries[entries.length-1];
  const comparable = entries.filter(x => x.model === latest.model && x.scope === latest.scope);
  if (comparable.length < 2) {
    area.append(element("span", t("training-ui.one-operation-is-maintained-after-further")));
    return;
  }
  const previous = comparable[comparable.length-2];
  const change = Math.round(latest.score)-Math.round(previous.score);
  const message = change > 0 ? t("training-ui.increase-of-points", { p0: change }) : change < 0 ? t("training-ui.decline-of-points", { p0: Math.abs(change) }) : t("training-ui.no-change-in-grade");
  area.append(element("span", t("training-ui.compared-to-the-previous-analysis-try-2", { p0: message })));
}
const saveButton = byId("save");
saveButton.addEventListener("click", async () => {
  if (saveButton.disabled) return;
  saveButton.disabled = true;
  const saveRecord = () => {
    const checked = [...byId("exercises").querySelectorAll("input:checked")].map(input => input.value);
    if (!checked.length) { byId("save-status").textContent = t("training-ui.mark-at-least-one-exercise-you"); return; }
    const day = generatePlan(data.goal,data.level).find(item => item.id === data.day);
    const record = {id:crypto.randomUUID(),date:new Date().toISOString(), name:day.name, goal:data.goal, level:data.level, exercises:checked};
    if (!persist(record)) return;
    byId("save-status").textContent = t("training-ui.practice-is-maintained-well-done-for");
    byId("exercises").querySelectorAll("input:checked").forEach(input => { selected.delete(selectedKey(input.value)); input.checked=false; });
    renderProgress();
  };
  try {
    await withTrainingLock(saveRecord);
  } finally {
    saveButton.disabled = false;
  }
});
renderPlan();
renderProgress();


// Exercise browsing is independent from workout history.
const catalogFilters = {
  query: byId("library-search"),
  category: byId("library-category"),
  level: byId("library-level")
};
for (const category of CATEGORIES) {
  const option = element("option", category);
  option.value = category;
  catalogFilters.category.append(option);
}
for (const level of FILTER_LEVELS) {
  const option = element("option", level);
  option.value = level;
  catalogFilters.level.append(option);
}
let catalogLimit = 12;
function renderCatalog() {
  let results = searchExercises({
    displayText: searchLabels,
    query: catalogFilters.query.value,
    category: catalogFilters.category.value,
    level: catalogFilters.level.value
  });
  byId("library-count").textContent = results.length ? t("training-ui.appropriate-exercises-2", { p0: results.length }) : t("training-ui.no-exercises-found-try-another-search");
  const list = byId("library-list");
  list.replaceChildren();
  for (const exercise of results.slice(0,catalogLimit)) {
    const card = element("article", undefined, "library-card");
    card.append(
      element("h3", exercise.name),
      element("p", [exercise.category,exercise.level,exercise.equipment].map(legacyText).join(" · "), "library-meta")
    );
    const detailButton = element("button", t("training-ui.exercise-details"), "library-detail-button");
    detailButton.type = "button";
    detailButton.setAttribute("aria-label", t("training-ui.exercise-details-3", { p0: legacyText(exercise.name) }));
    detailButton.addEventListener("click", () => showExerciseDetails(exercise));
    card.append(detailButton);
    list.append(card);
  }
  byId("library-more").hidden = results.length <= catalogLimit;
}
for (const input of Object.values(catalogFilters)) {
  input.addEventListener(input === catalogFilters.query ? "input" : "change", () => {
    catalogLimit = 12;
    renderCatalog();
  });
}
byId("library-more").addEventListener("click", () => {
  catalogLimit += 12;
  renderCatalog();
});
renderCatalog();

function syncNavigation() {
  const library = location.hash === "#library";
  if (library) byId("nav-library").setAttribute("aria-current","location");
  else byId("nav-library").toggleAttribute("aria-current",false);
  byId("nav-training").setAttribute("aria-current","page");
}
window.addEventListener("hashchange",syncNavigation);
syncNavigation();
function landOnLibrary() {
  if (location.hash === "#library") requestAnimationFrame(() => byId("library").scrollIntoView({block:"start"}));
}
// Initial fragment navigation can happen before the dynamic plan has changed layout.
// Re-align after the page resources have finished loading as well.
if (document.readyState === "complete") landOnLibrary();
else window.addEventListener("load", landOnLibrary, {once:true});

const detailsDialog = byId("exercise-dialog");
function appendExerciseMedia(content,exercise){
  if(FITNESS_ART[exercise.name]){
    content.append(fitnessFigure(FITNESS_ART[exercise.name],exercise.name));
    return;
  }
  const anatomy=anatomySlugs[exercise.name];
  if(anatomy){
    const figure=element("figure",undefined,"training-exercise-media");
    const image=element("img");
    image.src="./assets/anatomy/"+anatomy+".webp";
    image.alt=t("training-ui.exercise-illustration-2", { p0: legacyText(exercise.name) });
    image.loading="lazy";image.decoding="async";image.width=640;image.height=640;
    figure.append(image,element("figcaption",t("training-ui.illustration-from-the-movalyt-library-for")));
    content.append(figure);
    return;
  }
  const slug=illustrationSlugs[exercise.name];
  if(slug){
    const figure=element("figure",undefined,"training-exercise-media");
    const image=element("img");image.src="./assets/exercises/"+slug+"/frame-1.svg";image.alt=t("training-ui.exercise-illustration-2", { p0: legacyText(exercise.name) });
    image.loading="lazy";image.decoding="async";image.width=320;image.height=250;
    const caption=element("figcaption",(t("training-ui.source-workout-guide-everkinetic") + " "));
    const credit=element("a",t("training-ui.cc-by-sa-4-0-license"));credit.href="./assets/exercises/ATTRIBUTION.md";caption.append(credit);
    figure.append(image,caption);content.append(figure);
    return;
  }
  const diagramId=schematicExerciseIds[exercise.name];
  if(diagramId){
    const figure=element("figure",undefined,"exercise-schematic");
    const diagram=createSchematic(diagramId,exercise.name,document);
    if(diagram){
      figure.append(diagram,element("figcaption",t("training-ui.original-schematic-illustration-for-illustration-only")));
      content.append(figure);
    }
  }
}
function showExerciseDetails(exercise, fromWorkout=false, planName=exercise.name) {
  byId("exercise-detail-title").textContent = legacyText(planName);
  const content = byId("exercise-detail-content");
  content.replaceChildren();
  const meta = element("div", undefined, "detail-meta");
  for (const text of [exercise.category,exercise.level,exercise.equipment].filter(Boolean)) meta.append(element("span",text));
  content.append(meta);
  appendExerciseMedia(content,exercise);
  content.append(element("h3",t("training-ui.how-to-perform")),element("p",exerciseSteps[exercise.name] || exercise.tip,"detail-explanation"));
  if(planName!==exercise.name)meta.append(element("span",t("training-ui.featured-performance", { p0: legacyText(exercise.name) })));
  if(exerciseSteps[exercise.name])content.append(element("h3",t("training-ui.emphasis-in-movement")),element("p",exercise.tip));
  const guide=Object.values(planGuides).find(([name])=>name===exercise.name);
  if(guide)content.append(element("h3",t("training-ui.what-to-check")),element("p",guide[1]),element("h3",t("training-ui.easier-option")),element("p",guide[2]));
  const path=progressionFor(exercise.name);
  if(path){
    const section=element("section",undefined,"progression-path");
    section.append(element("h3",t("training-ui.suggested-practice-order-2", { p0: legacyText(path.name) })),element("p",t("training-ui.step-of-you-can-stay-here", { p0: path.index+1, p1: path.steps.length })));
    const controls=element("div",undefined,"progression-controls");
    for(const [offset,label] of [[-1,t("training-ui.previous-stage")],[1,t("training-ui.next-step")]]){
      const nextName=path.steps[path.index+offset];
      const nextExercise=nextName&&EXERCISES.find(item=>item.name===nextName);
      if(!nextExercise)continue;
      const button=element("button",label+": "+legacyText(nextExercise.name),"progression-button");
      button.type="button";
      button.addEventListener("click",()=>showExerciseDetails(nextExercise,fromWorkout,nextExercise.name));
      controls.append(button);
    }
    section.append(controls);
    content.append(section);
  }
  const builderId = Object.keys(LIBRARY).find(id => LIBRARY[id].name === exercise.name ||
    planGuides[id]?.[0] === exercise.name);
  const add = byId("detail-add-exercise");
  add.hidden = fromWorkout || !builderId;
  if (builderId) {
    const alreadySelected = customSelected.has(builderId);
    add.textContent = alreadySelected ? t("training-ui.the-personal-training-presentation")
      : workoutAvailability === "active" ? t("training-ui.finish-the-active-exercise-before-adding")
      : workoutAvailability === "unknown" ? t("training-ui.saved-training-mode-not-available")
      : customSelected.size === 8 ? t("training-ui.personal-training-already-includes-8-exercises")
      : t("training-ui.add-to-custom-workout");
    add.disabled = !alreadySelected && (workoutAvailability !== "available" || customSelected.size === 8);
    add.onclick = () => {
      if (!customSelected.has(builderId)) {
        if (workoutAvailability !== "available" || customSelected.size === 8) return;
        customSelected.add(builderId);
        saveCustomDraft();
        renderCustomExercises();
      }
      detailsDialog.close();
      location.hash = "custom-workout";
      byId("custom-workout-title").focus();
    };
  }
  byId("detail-return-workout").hidden = !fromWorkout;
  if (!detailsDialog.open) detailsDialog.showModal();
  byId("exercise-detail-title").focus({preventScroll:true});
}
byId("exercise-detail-close").addEventListener("click", () => detailsDialog.close());
const exerciseFromWorkout = new URLSearchParams(location.search).get("exercise");
if (exerciseFromWorkout && Object.hasOwn(LIBRARY,exerciseFromWorkout)) {
  const source = LIBRARY[exerciseFromWorkout];
  const name = planGuides[exerciseFromWorkout]?.[0] || source.name;
  const catalogueMatch = searchExercises({query:name}).find(item => item.name === name);
  showExerciseDetails(catalogueMatch || {name,equipment:source.equipment,tip:source.tip},true,source.name);
}

function refreshSavedTraining() {
  try {
    const latest = readTraining(localStorage);
    data.sessions = latest.sessions;
    if (GOALS.some(item => item.id === latest.goal)) data.goal = latest.goal;
    if (LEVELS.some(item => item.id === latest.level)) data.level = latest.level;
    if (["A","B","C"].includes(latest.day)) data.day = latest.day;
    byId("goal").value = data.goal;
    byId("level").value = data.level;
    renderPlan();
    renderProgress();
  }
  catch { byId("save-status").textContent = t("training-ui.the-saved-history-cannot-be-read"); }
}
window.addEventListener("pageshow",refreshSavedTraining);
window.addEventListener("storage",event => {
  if (event.key === DRAFT_KEY || event.key === null) {
    restoreCustomDraft();
    renderCustomExercises();
  }
  if ([ACTIVE_KEY,KEY,null].includes(event.key)) refreshSavedTraining();
});
