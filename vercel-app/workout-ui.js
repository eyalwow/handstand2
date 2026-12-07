import { t, legacyText } from "./i18n.js";
import { LIBRARY } from "./training-core.js";
import { ACTIVE_KEY, TRAINING_KEY, createWorkout, changeWorkout, readWorkout, saveWorkout, saveFinishedWorkout, workoutSummary, remainingRest, readTraining, exerciseRecords } from "./workout-core.js";

const $ = id => document.getElementById(id);
const params = new URLSearchParams(location.search);
const requested = {goal:params.get("goal") || undefined,level:params.get("level") || undefined,day:params.get("day") || undefined,exerciseId:params.get("exercise") || null,
  exerciseIds:params.getAll("exercise"),customName:params.get("name") || ""};
let workout = null;
let savedSnapshot = null;
let storage = null;
let historySaved = false;
let announcedEnd = null;
const AUTO_REST_KEY = "movalyt-workout-auto-rest-v1";
let previousRecords = [];
$("auto-rest").addEventListener("change", () => {
  try { storage.setItem(AUTO_REST_KEY, $("auto-rest").checked ? "1" : "0"); }
  catch { status(t("workout-ui.the-choice-of-rest-will-apply")); }
});
const formatTime = seconds => Math.floor(seconds/60).toString().padStart(2,"0") + ":" + (seconds%60).toString().padStart(2,"0");
const node = (tag,text,className) => {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = legacyText(text);
  if (className) el.className = className;
  return el;
};
const exercisePicker = $("workout-exercise");
for (const [id,info] of Object.entries(LIBRARY)) {
  const option=node("option",info.name);option.value=id;exercisePicker.append(option);
}
exercisePicker.value=Object.hasOwn(LIBRARY,requested.exerciseId)?requested.exerciseId:"";
$("single-exercise-choice").hidden = requested.exerciseIds.filter(id => Object.hasOwn(LIBRARY,id)).length > 0;
exercisePicker.addEventListener("change",()=>{requested.exerciseId=exercisePicker.value || null;render();});
function status(message, retry=false) {
  $("storage-status").textContent = message;
  $("retry-save").hidden = !retry;
}
function syncHistory() {
  try {
    saveFinishedWorkout(storage,workout);
    historySaved = true;
    status("");
  } catch {
    historySaved = false;
    status(t("workout-ui.the-training-was-saved-on-the"),true);
  }
}
function withLock(fn) {
  return navigator.locks ? navigator.locks.request("handstand-lab-training-storage",fn) : Promise.resolve().then(fn);
}
async function act(action, focused = document.activeElement) {
  await withLock(() => {
    try {
      if (storage.getItem(ACTIVE_KEY) !== savedSnapshot) {
        load();
        status(t("workout-ui.training-was-updated-in-another-window"));
        return;
      }
      const next = changeWorkout(workout,action);
      saveWorkout(storage,next);
      workout = next;
      savedSnapshot = JSON.stringify(next);
      status("");
      if (workout.finishedAt) syncHistory();
      if (action.type === "set-value") {
        // Keep the current field in place so tapping a checkbox while editing
        // still reaches that checkbox after the field commits on blur.
        if (focused) focused.value = action.value === null ? "" : String(action.value);
        return;
      }
    } catch {
      status(t("workout-ui.the-change-has-not-been-saved"));
    }
    const operationalTop = action.type === "exercise" && focused?.closest?.('.exercise-navigation')
      ? document.querySelector('.rest-panel').getBoundingClientRect().top : null;
    render();
    if (action.type === "set") $("set-list").children[action.index].children[0].children[0].focus({preventScroll:true});
    if (action.type === "set-value") $("set-list").children[action.index].children[1].children[1].focus({preventScroll:true});
    if (action.type === "exercise") {
      // Keep next/previous keyboard focus in the operational area. Exercise tabs
      // are recreated by render(), so restore their selected counterpart instead.
      const control = focused?.id ? $(focused.id) : $("exercise-tabs").children[workout.currentExercise];
      control?.focus({preventScroll:true});
      if (operationalTop !== null) {
        const delta = document.querySelector('.rest-panel').getBoundingClientRect().top - operationalTop;
        window.scrollBy({top:delta, behavior:'instant'});
      }
      $("workout-announcement").textContent = $("exercise-position").textContent + ': ' + $("exercise-name").textContent;
    }
    if (action.type === "finish" && workout.finishedAt) $("summary-title").focus();
  });
}
function load() {
  try {
    storage = window.localStorage;
    $("auto-rest").checked = storage.getItem(AUTO_REST_KEY) === "1";
    try { previousRecords = exerciseRecords(readTraining(storage).sessions); }
    catch { previousRecords = []; }
    workout = readWorkout(storage);
    savedSnapshot = storage.getItem(ACTIVE_KEY);
    historySaved = false;
    if (workout?.finishedAt) syncHistory();
    if (params.get("start") === "1" && workout?.finishedAt && historySaved) workout = null;
    render();
  } catch {
    $("ready").hidden = true;
    $("active-workout").hidden = true;
    $("summary").hidden = true;
    status(t("workout-ui.the-saved-training-could-not-be"));
  }
}
function render() {
  $("ready").hidden = Boolean(workout);
  $("active-workout").hidden = !workout || Boolean(workout.finishedAt);
  $("summary").hidden = !workout?.finishedAt;
  if (!workout) {
    const preview = createWorkout(requested);
    $("ready-title").textContent = legacyText(preview.name);
    $("ready-description").textContent = t("workout-ui.exercises-sets", { p0: preview.exercises.length, p1: workoutSummary(preview).totalSets });
    $("ready-exercises").replaceChildren(...preview.exercises.map(exercise =>
      node("li", legacyText(LIBRARY[exercise.id].name) + " · " + exercise.sets + " × " + legacyText(exercise.target))
    ));
    return;
  }
  if (workout.finishedAt) { renderSummary(); return; }
  const summary = workoutSummary(workout);
  const exercise = workout.exercises[workout.currentExercise];
  const info = LIBRARY[exercise.id];
  $("session-name").textContent = legacyText(workout.name);
  $("progress-label").textContent = t("workout-ui.of-sets-completed", { p0: summary.completedSets, p1: summary.totalSets });
  $("workout-progress").max = summary.totalSets;
  $("workout-progress").value = summary.completedSets;
  const tabs = $("exercise-tabs");
  tabs.replaceChildren();
  workout.exercises.forEach((ex,index) => {
    const done = ex.completed.every(Boolean);
    const button = node("button",String(index+1) + (done ? " ✓" : ""));
    button.type = "button";
    button.setAttribute("aria-label",legacyText(LIBRARY[ex.id].name) + (done ? (" " + t("workout-ui.completed")) : ""));
    button.setAttribute("aria-pressed",String(index === workout.currentExercise));
    button.addEventListener("click",() => act({type:"exercise",index},button));
    tabs.append(button);
  });
  $("exercise-position").textContent = t("workout-ui.exercise-of", { p0: workout.currentExercise+1, p1: workout.exercises.length });
  $("exercise-name").textContent = legacyText(info.name);
  $("prescription").textContent = t("workout-ui.sets-6", { p0: exercise.sets, p1: legacyText(exercise.target), p2: legacyText(info.equipment) });
  $("exercise-tip").textContent = legacyText(info.tip);
  $("exercise-details").href = "./training.html?" + new URLSearchParams({exercise:exercise.id});
  const lastMeasurement = previousRecords.find(record => record.id === exercise.id);
  const previous = $("previous-exercise-measurement");
  previous.hidden = !lastMeasurement;
  if (lastMeasurement) previous.textContent = t("workout-ui.last-practice-with-measurement-2", { p0: lastMeasurement.latest, p1: legacyText(lastMeasurement.unit) });
  const sets = $("set-list");
  sets.replaceChildren();
  exercise.completed.forEach((done,index) => {
    const row = node("div",undefined,"set-row");
    const choice = node("label",undefined,"set-choice");
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = done;
    checkbox.addEventListener("change",() => act({type:"set",index,done:checkbox.checked,startRest:$("auto-rest").checked}));
    choice.append(checkbox,node("span",t("workout-ui.set-2", { p0: index+1 })));
    const unit = info.perSide
      ? info.unit === "sec" ? t("workout-ui.seconds-on-each-side") : t("workout-ui.rehearsals-per-foot")
      : info.unit === "sec" ? t("workout-ui.seconds") : t("workout-ui.repetitions");
    const measurement = node("label",undefined,"set-measurement");
    measurement.append(node("span",unit));
    const field = document.createElement("input");
    field.type = "number";
    field.min = "1";
    field.max = "1000";
    field.step = "1";
    field.inputMode = "numeric";
    field.value = Number.isInteger(exercise.setValues?.[index]) ? String(exercise.setValues[index]) : "";
    field.setAttribute("aria-label",t("workout-ui.set-7", { p0: legacyText(info.name), p1: index+1, p2: unit }));
    field.addEventListener("change",() => {
      if (field.value === "") { act({type:"set-value",index,value:null},field); return; }
      const value = Number(field.value);
      if (!Number.isInteger(value) || value < 1 || value > 1000) {
        status(t("workout-ui.enter-an-integer-from-1-to-3", { p0: unit }));
        field.value = Number.isInteger(exercise.setValues?.[index]) ? String(exercise.setValues[index]) : "";
        return;
      }
      act({type:"set-value",index,value},field);
    });
    measurement.append(field);
    row.append(choice,measurement);
    sets.append(row);
  });
  $("rest-note").textContent = t("workout-ui.suggested-rest-seconds", { p0: exercise.rest });
  $("previous").disabled = workout.currentExercise === 0;
  $("next").textContent = workout.currentExercise === workout.exercises.length-1 ? t("workout-ui.to-conclude-the-training") : t("workout-ui.next-exercise");
  $("finish").disabled = !summary.completedSets;
  tick();
}
function tick() {
  if (!workout || workout.finishedAt) return;
  $("elapsed").textContent = formatTime(workoutSummary(workout).seconds);
  const remaining = remainingRest(workout);
  $("rest-time").textContent = formatTime(remaining);
  const paused = Number.isInteger(workout.restPausedRemaining);
  $("start-rest").textContent = paused ? t("workout-ui.continued-rest") : remaining ? t("workout-ui.restart") : t("workout-ui.start-rest");
  $("pause-rest").hidden = !remaining || paused;
  $("skip-rest").hidden = !remaining && !paused;
  if (paused) {
    $("rest-announcement").textContent = t("workout-ui.rest-is-suspended-it-can-be");
  } else if (workout.restEndsAt !== null && !remaining) {
    if (announcedEnd !== workout.restEndsAt) {
      $("rest-announcement").textContent = t("workout-ui.rest-is-over-we-can-proceed");
      announcedEnd = workout.restEndsAt;
    }
  } else {
    $("rest-announcement").textContent = "";
  }
}
function renderSummary() {
  const summary = workoutSummary(workout);
  $("summary-name").textContent = legacyText(workout.name);
  const stats = $("summary-stats");
  stats.replaceChildren();
  for (const [value,label] of [[summary.completedSets + "/" + summary.totalSets,t("workout-ui.completed-sets-2")],[summary.completedExercises + "/" + summary.totalExercises,t("workout-ui.completed-exercises")],[Math.floor(summary.seconds/60),t("workout-ui.minutes-since-the-start")]]) {
    const card = node("div",undefined,"stat");
    card.append(node("strong",String(value)),node("span",label));
    stats.append(card);
  }
  $("summary-duration").textContent = t("workout-ui.total-time-including-time-off-screen", { p0: formatTime(summary.seconds) });
  const list = $("summary-exercises");
  list.replaceChildren();
  for (const ex of summary.setResults) {
    const item = node("article");
    item.append(node("strong",LIBRARY[ex.id].name),node("p",t("workout-ui.of-sets-completed-destination-2", { p0: ex.completedSets, p1: ex.plannedSets, p2: legacyText(ex.target) })));
    const unit = legacyText(ex.unitLabel) ?? (ex.unit === "sec" ? t("workout-ui.seconds") : t("workout-ui.repetitions"));
    const recorded = ex.values.map((value,index) => Number.isInteger(value) ? t("workout-ui.set-10", { p0: index+1, p1: value, p2: unit }) : null).filter(Boolean);
    if (recorded.length) item.append(node("p",t("workout-ui.results-2", { p0: recorded.join(" · ") })));
    list.append(item);
  }
  $("history-status").textContent = historySaved ? t("workout-ui.training-is-preserved-in-history") : t("workout-ui.the-addition-to-history-is-awaiting");
}
function confirmFinish() {
  const summary = workoutSummary(workout);
  if (!summary.completedSets) {
    status(t("workout-ui.mark-at-least-one-set-performed"));
    return;
  }
  $("finish-description").textContent = summary.completedSets === summary.totalSets ?
    t("workout-ui.all-sets-completed-keep-the-practice") :
    t("workout-ui.completed-out-of-sets-only-the", { p0: summary.completedSets, p1: summary.totalSets });
  $("finish-dialog").showModal();
}
$("begin").addEventListener("click",() => withLock(() => {
  try {
    const existing = readWorkout(storage);
    if (existing && !existing.finishedAt) { load(); return; }
    if (existing?.finishedAt) saveFinishedWorkout(storage,existing);
    const next = createWorkout(requested);
    saveWorkout(storage,next);
    workout = next;
    params.delete("start");
    history.replaceState(null,"",location.pathname + "?" + params.toString());
    savedSnapshot = JSON.stringify(next);
    status("");
    render();
    $("exercise-name").focus({preventScroll:true});
  } catch { status(t("workout-ui.we-couldn-t-get-started-and")); }
}));
$("start-rest").addEventListener("click",() => act({type:Number.isInteger(workout?.restPausedRemaining) ? "resume-rest" : "rest"}));
$("pause-rest").addEventListener("click",() => act({type:"pause-rest"}));
$("skip-rest").addEventListener("click",() => act({type:"skip-rest"}));
$("previous").addEventListener("click",() => act({type:"exercise",index:workout.currentExercise-1},$("previous")));
$("next").addEventListener("click",() => workout.currentExercise === workout.exercises.length-1 ? confirmFinish() : act({type:"exercise",index:workout.currentExercise+1},$("next")));
$("finish").addEventListener("click",confirmFinish);
$("continue-workout").addEventListener("click",() => $("finish-dialog").close());
$("confirm-finish").addEventListener("click",() => {
  $("finish-dialog").close();
  act({type:"finish"});
});
$("retry-save").addEventListener("click",() => withLock(() => { syncHistory(); render(); }));
window.addEventListener("storage",event => {
  if ([ACTIVE_KEY,TRAINING_KEY,null].includes(event.key)) load();
});
window.addEventListener("pageshow",load);
document.addEventListener("visibilitychange",() => { if (!document.hidden) load(); });
load();
setInterval(tick,250);

