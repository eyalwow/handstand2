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
const dateFormatter = new Intl.DateTimeFormat("he-IL", {day:"numeric", month:"long", year:"numeric"});
let data = {goal:"handstand", level:"beginner", day:"A", sessions:[]};
let storageWritable = true;
let workoutAvailability = "available";
const selected = new Set();
const customSelected = new Set();
const DRAFT_KEY = "movalyt-custom-workout-draft-v1";
const customName = byId("custom-workout-name");
const defaultCustomName = customName.value;
function restoreCustomDraft() {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    const draft = raw === null ? {name:defaultCustomName, exercises:[]} : JSON.parse(raw);
    if (!draft || typeof draft.name !== "string" || !Array.isArray(draft.exercises)) return;
    const exercises = draft.exercises.filter(id => typeof id === "string" && Object.hasOwn(LIBRARY,id));
    customSelected.clear();
    for (const id of [...new Set(exercises)].slice(0,8)) customSelected.add(id);
    customName.value = draft.name.slice(0,48);
  } catch { /* A storage error should not stop the builder. */ }
}
function saveCustomDraft() {
  try {
    localStorage.setItem(DRAFT_KEY, JSON.stringify({name:customName.value.slice(0,48), exercises:[...customSelected]}));
  } catch {
    byId("custom-draft-status").textContent = "טיוטת האימון לא נשמרה במכשיר.";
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
  byId("save-status").textContent = "לא ניתן לקרוא או לשמור את המידע בדפדפן. בדקו את הגדרות האחסון.";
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
    byId("save-status").textContent = "לא הצלחנו לשמור בדפדפן. בדקו שיש מקום ואחסון זמין.";
    return false;
  }
}
function renderWorkoutLink() {
  const link = byId("start-workout");
  workoutAvailability = "available";
  link.href = "./workout.html?" + new URLSearchParams({start:"1",goal:data.goal,level:data.level,day:data.day}).toString();
  link.textContent = "התחלת אימון";
  byId("launch-workout-description").textContent = (generatePlan(data.goal,data.level).find(item=>item.id===data.day)?.name || "התוכנית שלך") + " · ההתקדמות נשמרת במכשיר";
  try {
    const active = readWorkout(localStorage);
    if (active && !active.finishedAt) {
      workoutAvailability = "active";
      link.href = "./workout.html";
      link.textContent = "המשך האימון השמור";
      byId("launch-workout-description").textContent = active.name + " · אימון שהתחלת וטרם סיימת";
    }
  } catch {
    workoutAvailability = "unknown";
    byId("launch-workout-description").textContent = "לא ניתן לבדוק אימון שמור. פתחו את מסך האימון כדי לבדוק את מצב האחסון.";
  }
  updateCustomWorkout();
}
function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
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
  const order = [...customSelected].map(id => LIBRARY[id].name);
  const countLabel = byId("custom-selection-count");
  countLabel.textContent = count ? count + " מתוך 8 תרגילים · סדר הביצוע: " + order.join(" ← ") : "בחרו לפחות תרגיל אחד כדי להתחיל.";
  renderCustomOrder(focusId, direction);
  for (const checkbox of byId("custom-exercises").querySelectorAll("input[type=checkbox]")) {
    checkbox.disabled = workoutAvailability !== "available" || (!checkbox.checked && count >= 8);
  }
  const start = byId("start-custom-workout");
  start.disabled = count === 0 || workoutAvailability !== "available";
  byId("custom-workout-status").textContent = workoutAvailability === "active"
    ? "יש אימון פעיל. המשיכו אותו וסיימו לפני התחלת אימון חדש."
    : workoutAvailability === "unknown" ? "לא ניתן לקרוא את האימון השמור, ולכן אי אפשר להתחיל אימון נוסף כרגע." : "";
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
    up.setAttribute("aria-label","העברת "+LIBRARY[id].name+" למעלה בסדר האימון");
    up.addEventListener("click",()=>moveCustomExercise(id,-1));
    const down=element("button","↓");
    down.type="button";
    down.disabled=index===ids.length-1;
    down.setAttribute("aria-label","העברת "+LIBRARY[id].name+" למטה בסדר האימון");
    down.addEventListener("click",()=>moveCustomExercise(id,1));
    const remove = element("button","×");
    remove.type = "button";
    remove.setAttribute("aria-label","הסרת " + LIBRARY[id].name + " מהאימון האישי");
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
  const matches=Object.entries(LIBRARY).filter(([,exercise])=>!query||normalizeSearch([exercise.name,exercise.equipment,exercise.tip].join(" ")).includes(query));
  list.replaceChildren();
  if(!matches.length)list.append(element("p","לא נמצאו תרגילים מתאימים. נסו חיפוש אחר או מחקו את הטקסט.","empty"));
  for (const [id, exercise] of matches) {
    const row = element("div", undefined, "exercise custom-exercise");
    const input = document.createElement("input");
    input.type = "checkbox";
    input.id = "custom-exercise-" + id;
    input.checked = customSelected.has(id);
    input.setAttribute("aria-label", "הוספת " + exercise.name + " לאימון האישי");
    const label = document.createElement("label");
    label.htmlFor = input.id;
    label.append(element("strong", exercise.name), element("span", exercise.equipment + " · " + exercise.tip, "tip"));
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
    const button = element("button", "אימון " + item.id);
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
  byId("workout-title").textContent = day.name;
  byId("workout-focus").textContent = day.focus;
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
      element("span", prescription.sets + " סטים × " + prescription.target + " · מנוחה " + prescription.rest + " שניות · " + exercise.equipment, "prescription"),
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
  const weekdayFormat = new Intl.DateTimeFormat("he-IL",{weekday:"short"});
  const fullDateFormat = new Intl.DateTimeFormat("he-IL",{dateStyle:"full"});
  for (const day of week) {
    const item = element("div",undefined,"activity-day");
    item.setAttribute("role","listitem");
    item.setAttribute("aria-label",fullDateFormat.format(day.date)+": "+(day.count === 1 ? "אימון אחד נשמר" : day.count+" אימונים נשמרו"));
    const track = element("span",undefined,"activity-track");
    track.setAttribute("aria-hidden","true");
    const intensity = day.count ? Math.max(1,Math.ceil(day.count/maxDailyCount*4)) : 0;
    track.append(element("span",undefined,"activity-bar activity-bar--"+intensity));
    item.append(element("span",weekdayFormat.format(day.date)),track,element("span",String(day.count),"activity-count"));
    weekChart.append(item);
  }
  const weeklyTotal = week.reduce((sum,day)=>sum+day.count,0);
  byId("weekly-activity-summary").textContent = weeklyTotal
    ? (weeklyTotal === 1 ? "אימון אחד נשמר" : weeklyTotal+" אימונים נשמרו")+" בשבוע הזה. אפשר לראות באילו ימים קל לכם להתמיד."
    : "עוד אין אימונים שמורים בשבוע הזה. כשיתווסף אימון, הוא יופיע כאן לפי היום שבו נשמר.";
  const metrics = [
    [sessions.length, "אימונים שנשמרו"],
    [weeklyTotal, "בשבעת הימים האחרונים"],
    [sessions.reduce((sum,s) => sum + s.exercises.length, 0), "תרגילים שבוצעו"]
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
    empty.append(illustration,element("p", "כשתשמרו אימון הוא יופיע כאן.", "empty"));
    history.append(empty);
  }
  for (const session of sessions) {
    const item = element("article", undefined, "history-item");
    item.append(element("strong", session.name + " · " + dateFormatter.format(new Date(session.date))));
    item.append(element("p", session.exercises.map(id => LIBRARY[id].name).join(" · ")));
    if (Array.isArray(session.setResults)) {
      const sets = session.setResults.filter(ex => ex && Number.isInteger(ex.completedSets) && ex.completedSets >= 0).reduce((sum,ex) => sum + ex.completedSets,0);
      item.append(element("p",sets + " סטים הושלמו" + (Number.isFinite(session.minutes) ? " · " + session.minutes + " דקות" : "")));
      const measured = session.setResults.flatMap(ex => {
        if (!ex || !Object.hasOwn(LIBRARY,ex.id) || !Array.isArray(ex.values)) return [];
        const knownLabels = ["שניות","חזרות","שניות לכל צד","חזרות לכל רגל"];
        const unit = knownLabels.includes(ex.unitLabel) ? ex.unitLabel :
          ex.unit === "sec" ? (LIBRARY[ex.id].perSide ? "שניות לכל צד" : "שניות") :
          ex.unit === "reps" ? (LIBRARY[ex.id].perSide ? "חזרות לכל רגל" : "חזרות") : null;
        if (!unit) return [];
        const results = ex.values.map((value,index) => Number.isInteger(value) && value >= 1 && value <= 1000 ? "סט " + (index+1) + ": " + value + " " + unit : null).filter(Boolean);
        return results.length ? [LIBRARY[ex.id].name + ": " + results.join(", ")] : [];
      });
      if (measured.length) {
        const details = element("details",undefined,"history-measurements");
        details.append(element("summary","תוצאות לפי סט"));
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
    area.append(element("p","כשתזינו חזרות או שניות לצד סט שהושלם, המדידות יופיעו כאן.","empty"));
    return;
  }
  for (const record of records) {
    const {unit, attempts} = record;
    const item=element("article",undefined,"exercise-progress-item");
    item.append(element("strong",record.info.name));
    item.append(element("p","באימון האחרון עם מדידה: "+record.latest+" "+unit+" · הערך הגבוה ביותר: "+record.best+" "+unit));
    item.append(element("p",attempts.length+" "+(attempts.length===1?"אימון עם מדידה":"אימונים עם מדידה")+" · "+dateFormatter.format(new Date(attempts[0].date)),"exercise-progress-date"));
    if (attempts.length > 1) {
      const details = element("details", undefined, "exercise-record-history");
      details.append(element("summary", "המדידות האחרונות"));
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
  area.replaceChildren(element("strong", "עמידת הידיים שלי"));
  let entries = [];
  try {
    const raw = JSON.parse(localStorage.getItem(SCORE_KEY) || "[]");
    if (Array.isArray(raw)) entries = raw.filter(x => x && typeof x.model === "string" && Number.isFinite(x.score) && x.score >= 0 && x.score <= 100 && Number.isFinite(Date.parse(x.date))).sort((a,b) => Date.parse(a.date)-Date.parse(b.date));
  } catch { /* The rest of the page remains available. */ }
  if (!entries.length) {
    area.append(element("span", "ניתוחים מתאימים יישמרו כאן כשתבדקו עמידת ידיים."));
    return;
  }
  const latest = entries[entries.length-1];
  const comparable = entries.filter(x => x.model === latest.model && x.scope === latest.scope);
  if (comparable.length < 2) {
    area.append(element("span", "נשמר ניתוח אחד. אחרי ניתוח נוסף אפשר יהיה לראות שינוי."));
    return;
  }
  const previous = comparable[comparable.length-2];
  const change = Math.round(latest.score)-Math.round(previous.score);
  const message = change > 0 ? "עלייה של " + change + " נקודות" : change < 0 ? "ירידה של " + Math.abs(change) + " נקודות" : "ללא שינוי בציון";
  area.append(element("span", message + " לעומת הניתוח הקודם. נסו לצלם באותה זווית ובתנאים דומים; זו הערכה בלבד."));
}
const saveButton = byId("save");
saveButton.addEventListener("click", async () => {
  if (saveButton.disabled) return;
  saveButton.disabled = true;
  const saveRecord = () => {
    const checked = [...byId("exercises").querySelectorAll("input:checked")].map(input => input.value);
    if (!checked.length) { byId("save-status").textContent = "סמנו לפחות תרגיל אחד שביצעתם."; return; }
    const day = generatePlan(data.goal,data.level).find(item => item.id === data.day);
    const record = {id:crypto.randomUUID(),date:new Date().toISOString(), name:day.name, goal:data.goal, level:data.level, exercises:checked};
    if (!persist(record)) return;
    byId("save-status").textContent = "האימון נשמר. כל הכבוד על ההתמדה!";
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
    query: catalogFilters.query.value,
    category: catalogFilters.category.value,
    level: catalogFilters.level.value
  });
  byId("library-count").textContent = results.length ? results.length + " תרגילים מתאימים" : "לא נמצאו תרגילים. נסו חיפוש או סינון אחר.";
  const list = byId("library-list");
  list.replaceChildren();
  for (const exercise of results.slice(0,catalogLimit)) {
    const card = element("article", undefined, "library-card");
    card.append(
      element("h3", exercise.name),
      element("p", [exercise.category,exercise.level,exercise.equipment].join(" · "), "library-meta")
    );
    const detailButton = element("button", "פרטי התרגיל", "library-detail-button");
    detailButton.type = "button";
    detailButton.setAttribute("aria-label", "פרטי התרגיל: " + exercise.name);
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
    image.alt=exercise.name+" — איור תרגיל";
    image.loading="lazy";image.decoding="async";image.width=640;image.height=640;
    figure.append(image,element("figcaption","איור מתוך ספריית MOVALYT · להמחשה, לא להערכה מקצועית"));
    content.append(figure);
    return;
  }
  const slug=illustrationSlugs[exercise.name];
  if(slug){
    const figure=element("figure",undefined,"training-exercise-media");
    const image=element("img");image.src="./assets/exercises/"+slug+"/frame-1.svg";image.alt=exercise.name+" — איור תרגיל";
    image.loading="lazy";image.decoding="async";image.width=320;image.height=250;
    const caption=element("figcaption","איור: Workout Guide / Everkinetic · ");
    const credit=element("a","רישיון CC BY-SA 4.0");credit.href="./assets/exercises/ATTRIBUTION.md";caption.append(credit);
    figure.append(image,caption);content.append(figure);
    return;
  }
  const diagramId=schematicExerciseIds[exercise.name];
  if(diagramId){
    const figure=element("figure",undefined,"exercise-schematic");
    const diagram=createSchematic(diagramId,exercise.name,document);
    if(diagram){
      figure.append(diagram,element("figcaption","איור סכמטי מקורי · להמחשה בלבד, לא צילום ולא בדיקת טכניקה"));
      content.append(figure);
    }
  }
}
function showExerciseDetails(exercise, fromWorkout=false, planName=exercise.name) {
  byId("exercise-detail-title").textContent = planName;
  const content = byId("exercise-detail-content");
  content.replaceChildren();
  const meta = element("div", undefined, "detail-meta");
  for (const text of [exercise.category,exercise.level,exercise.equipment].filter(Boolean)) meta.append(element("span",text));
  content.append(meta);
  appendExerciseMedia(content,exercise);
  content.append(element("h3","איך לבצע"),element("p",exerciseSteps[exercise.name] || exercise.tip,"detail-explanation"));
  if(planName!==exercise.name)meta.append(element("span","הביצוע המוצג: "+exercise.name));
  if(exerciseSteps[exercise.name])content.append(element("h3","דגש בתנועה"),element("p",exercise.tip));
  const guide=Object.values(planGuides).find(([name])=>name===exercise.name);
  if(guide)content.append(element("h3","מה לבדוק"),element("p",guide[1]),element("h3","אפשרות קלה יותר"),element("p",guide[2]));
  const path=progressionFor(exercise.name);
  if(path){
    const section=element("section",undefined,"progression-path");
    section.append(element("h3","סדר תרגול מוצע · "+path.name),element("p","שלב "+(path.index+1)+" מתוך "+path.steps.length+". אפשר להישאר כאן עד שניתן לבצע בשליטה וללא כאב."));
    const controls=element("div",undefined,"progression-controls");
    for(const [offset,label] of [[-1,"השלב הקודם"],[1,"השלב הבא"]]){
      const nextName=path.steps[path.index+offset];
      const nextExercise=nextName&&EXERCISES.find(item=>item.name===nextName);
      if(!nextExercise)continue;
      const button=element("button",label+": "+nextExercise.name,"progression-button");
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
    add.textContent = alreadySelected ? "הצגת האימון האישי"
      : workoutAvailability === "active" ? "סיימו את האימון הפעיל לפני ההוספה"
      : workoutAvailability === "unknown" ? "מצב האימון השמור אינו זמין"
      : customSelected.size === 8 ? "האימון האישי כבר כולל 8 תרגילים"
      : "הוספה לאימון האישי";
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
  catch { byId("save-status").textContent = "לא ניתן לקרוא את ההיסטוריה השמורה. המידע לא השתנה."; }
}
window.addEventListener("pageshow",refreshSavedTraining);
window.addEventListener("storage",event => {
  if (event.key === DRAFT_KEY || event.key === null) {
    restoreCustomDraft();
    renderCustomExercises();
  }
  if ([ACTIVE_KEY,KEY,null].includes(event.key)) refreshSavedTraining();
});
