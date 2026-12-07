import { LIBRARY, generatePlan } from "./training-core.js";
import { readTraining } from "./workout-core.js";
import { MAX_ITEMS, emptyPlans, readPlans, saveRoutine, deleteRoutine, setWeek, defaultItem, startRoutine,
  routineMinutes, targetText, weekAdherence } from "./routines-core.js";
import { node } from "./hub-ui.js";

const DRAFT_KEY = "movalyt-custom-workout-draft-v1";
const DAYS = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"];
const $ = id => document.getElementById(id);
const newId = () => "r" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const byName = (a, b) => LIBRARY[a].name.localeCompare(LIBRARY[b].name, "he");

let editing = null;       // routine being edited
let confirmDelete = "";

function load() {
  let plans = emptyPlans(), training = { goal: "handstand", level: "beginner", sessions: [] }, problem = "";
  try { training = readTraining(localStorage); }
  catch { problem = "לא ניתן לקרוא את היסטוריית האימונים. הנתונים לא שונו."; }
  try { plans = readPlans(localStorage); }
  catch { problem = "לא ניתן לקרוא את התוכניות השמורות. הנתונים לא שונו."; }
  return { plans, training, problem };
}

const say = text => { $("plans-status").textContent = text; };
function attempt(work, failure) {
  try { return work(); }
  catch { say(failure); return null; }
}

const button = (text, className, onClick, label) => {
  const el = node("button", text, className);
  el.type = "button";
  if (label) el.setAttribute("aria-label", label);
  el.addEventListener("click", onClick);
  return el;
};

function renderWeek({ plans, training }) {
  const days = generatePlan(training.goal, training.level);
  const options = [["", "מנוחה"], ...days.map(day => ["plan:" + day.id, day.name]),
    ...plans.routines.map(routine => ["routine:" + routine.id, routine.name])];
  $("week-editor").replaceChildren(...DAYS.map((name, index) => {
    const row = node("label", undefined, "week-row");
    const select = document.createElement("select");
    select.id = "week-" + index;
    for (const [value, text] of options) select.append(new Option(text, value));
    select.value = plans.week[index] ?? "";
    select.addEventListener("change", () => {
      const week = [...load().plans.week];
      week[index] = select.value || null;
      if (attempt(() => setWeek(localStorage, week), "הלוח לא נשמר.")) {
        say("הלוח נשמר.");
        render("week-" + index);
      }
    });
    if (index === new Date().getDay()) row.classList.add("today");
    row.append(node("span", name), select);
    return row;
  }));
  const week = weekAdherence(plans, training.sessions);
  $("week-summary").textContent = week.planned
    ? "השבוע: " + week.done + " ימי אימון שנשמרו מתוך " + week.planned + " שתוכננו."
    : "בחרו אימון לימים שבהם נוח לכם. אפשר להשאיר את כל השאר למנוחה.";
}

function start(routine) {
  const result = attempt(() => startRoutine(localStorage, routine), "לא ניתן להתחיל את האימון. הנתונים לא שונו.");
  if (!result) return;
  if (result.started) location.assign("./workout.html");
  else {
    say("יש אימון באמצע. סיימו אותו לפני שמתחילים חדש.");
    $("resume-link").hidden = false;
    $("resume-link").focus();
  }
}

function renderRoutines({ plans }) {
  const list = $("routine-list");
  if (!plans.routines.length) {
    list.replaceChildren(node("li", "עדיין אין תוכניות שמורות. צרו אחת עם התרגילים, הסטים והמנוחה שלכם.", "muted"));
  } else list.replaceChildren(...plans.routines.map(routine => {
    const item = node("li", undefined, "routine-card");
    item.append(node("h3", routine.name),
      node("p", routine.items.length + " תרגילים · בערך " + routineMinutes(routine) + " דקות", "muted"),
      node("p", routine.items.map(entry => LIBRARY[entry.id].name + " " + entry.sets + "×" + targetText(entry)).join(" · "), "routine-items"));
    const actions = node("div", undefined, "step-actions");
    const go = button("התחלה", "primary", () => start(routine), "התחלת " + routine.name);
    const edit = button("עריכה", "secondary", () => openEditor(structuredClone(routine)), "עריכת " + routine.name);
    const armed = confirmDelete === routine.id;
    const remove = button(armed ? "לחצו שוב למחיקה" : "מחיקה", "text-button", () => {
      if (!armed) { confirmDelete = routine.id; render("delete-" + routine.id); return; }
      confirmDelete = "";
      if (attempt(() => deleteRoutine(localStorage, routine.id), "המחיקה לא נשמרה.")) {
        say("התוכנית \"" + routine.name + "\" נמחקה.");
        render("new-routine");
      }
    });
    remove.id = "delete-" + routine.id;
    actions.append(go, edit, remove);
    item.append(actions);
    return item;
  }));
}

function openEditor(routine) {
  editing = routine;
  confirmDelete = "";
  $("editor").hidden = false;
  $("routine-name").value = routine.name;
  $("editor-status").textContent = "";
  $("exercise-search").value = "";
  renderPicker();
  renderItems();
  $("editor").scrollIntoView({ block: "start" });
  $("routine-name").focus({ preventScroll: true });
}

function closeEditor() {
  editing = null;
  $("editor").hidden = true;
}

function renderPicker() {
  const query = $("exercise-search").value.trim();
  const used = new Set(editing.items.map(item => item.id));
  const ids = Object.keys(LIBRARY)
    .filter(id => !used.has(id) && (!query || (LIBRARY[id].name + " " + LIBRARY[id].equipment).includes(query)))
    .sort(byName);
  const select = $("exercise-pick");
  select.replaceChildren(...ids.map(id => new Option(LIBRARY[id].name + " · " + LIBRARY[id].equipment, id)));
  $("add-exercise").disabled = !ids.length || editing.items.length >= MAX_ITEMS;
}

function field(item, key, label, min, max) {
  const wrap = node("label", undefined, "item-field");
  const input = document.createElement("input");
  input.type = "number";
  input.inputMode = "numeric";
  input.min = min;
  input.max = max;
  input.value = item[key];
  input.addEventListener("change", () => {
    const value = Math.round(Number(input.value));
    item[key] = Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : item[key];
    if (key === "low" && item.high < item.low) item.high = item.low;
    if (key === "high" && item.low > item.high) item.low = item.high;
    renderItems();
  });
  input.id = "field-" + item.id + "-" + key;
  wrap.append(node("span", label), input);
  return wrap;
}

function renderItems(focusId) {
  const active = focusId ?? document.activeElement?.id;
  $("routine-items").replaceChildren(...editing.items.map((item, index) => {
    const info = LIBRARY[item.id];
    const unit = info.unit === "sec" ? "שניות" : "חזרות";
    const row = node("li", undefined, "routine-item");
    row.append(node("h3", info.name + (info.perSide ? " (לכל צד)" : "")));
    const fields = node("div", undefined, "item-fields");
    fields.append(field(item, "sets", "סטים", 1, 12), field(item, "low", unit + " מ־", 1, 1000),
      field(item, "high", "עד", 1, 1000), field(item, "rest", "מנוחה (שנ׳)", 0, 600));
    const controls = node("div", undefined, "item-controls");
    const move = (text, step, label) => {
      const el = button(text, "secondary", () => {
        const [entry] = editing.items.splice(index, 1);
        editing.items.splice(index + step, 0, entry);
        renderItems(el.id);
      }, label + " את " + info.name);
      el.id = "move-" + item.id + "-" + step;
      el.disabled = index + step < 0 || index + step >= editing.items.length;
      return el;
    };
    controls.append(move("↑", -1, "להעלות"), move("↓", 1, "להוריד"),
      button("הסרה", "text-button", () => {
        editing.items.splice(index, 1);
        renderPicker();
        renderItems("add-exercise");
      }, "הסרת " + info.name));
    row.append(fields, controls);
    return row;
  }));
  if (active) $(active)?.focus({ preventScroll: true });
}

function render(focusId) {
  const state = load();
  if (state.problem) say(state.problem);
  renderWeek(state);
  renderRoutines(state);
  let draft = null;
  try { draft = JSON.parse(localStorage.getItem(DRAFT_KEY) ?? "null"); } catch { draft = null; }
  $("from-draft").hidden = !(Array.isArray(draft?.exercises) && draft.exercises.some(id => Object.hasOwn(LIBRARY, id)));
  if (focusId) $(focusId)?.focus({ preventScroll: true });
}

$("new-routine").addEventListener("click", () => openEditor({ id: newId(), name: "", items: [] }));
$("from-draft").addEventListener("click", () => {
  const draft = attempt(() => JSON.parse(localStorage.getItem(DRAFT_KEY)), "הטיוטה אינה קריאה.");
  if (!draft) return;
  const ids = [...new Set(draft.exercises)].filter(id => Object.hasOwn(LIBRARY, id)).slice(0, MAX_ITEMS);
  openEditor({ id: newId(), name: String(draft.name ?? "").slice(0, 48), items: ids.map(defaultItem) });
});
$("exercise-search").addEventListener("input", renderPicker);
$("add-exercise").addEventListener("click", () => {
  const id = $("exercise-pick").value;
  if (!id || editing.items.length >= MAX_ITEMS) return;
  editing.items.push(defaultItem(id));
  $("editor-status").textContent = LIBRARY[id].name + " נוסף.";
  renderPicker();
  renderItems("add-exercise");
});
$("cancel-routine").addEventListener("click", () => { closeEditor(); $("new-routine").focus(); });
$("routine-form").addEventListener("submit", event => {
  event.preventDefault();
  const name = $("routine-name").value.trim();
  if (!name) { $("editor-status").textContent = "תנו שם לתוכנית."; $("routine-name").focus(); return; }
  if (!editing.items.length) { $("editor-status").textContent = "הוסיפו לפחות תרגיל אחד."; $("exercise-search").focus(); return; }
  try { saveRoutine(localStorage, { ...editing, name }); }
  catch { $("editor-status").textContent = "התוכנית לא נשמרה. אפשר לשמור עד 20 תוכניות, ובדקו שהאחסון זמין."; return; }
  closeEditor();
  say("התוכנית \"" + name + "\" נשמרה.");
  render("new-routine");
});

render();
const requested = new URLSearchParams(location.search).get("add");
if (requested && Object.hasOwn(LIBRARY, requested)) openEditor({ id: newId(), name: "", items: [defaultItem(requested)] });
window.addEventListener("pageshow", () => render());
window.addEventListener("storage", () => render());
