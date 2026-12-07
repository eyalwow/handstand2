// Guided player layered on the workout screen: hold timer, rep counter, cues, wake lock and optional auto advance.
// It records results only through the screen's own fields and checkboxes, so saving rules are unchanged.
import { LIBRARY } from "./training-core.js";
import { readWorkout } from "./workout-core.js";
import { node } from "./hub-ui.js";

const PREFS_KEY = "movalyt-player-prefs-v1";
const COUNTDOWN = 3;
const $ = id => document.getElementById(id);

const prefs = { sound: true, advance: false };
try { Object.assign(prefs, JSON.parse(localStorage.getItem(PREFS_KEY) || "{}")); } catch { /* defaults */ }
const savePrefs = () => { try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch { /* session only */ } };

let audio = null;
function cue(frequency = 660, duration = 0.12, vibrate = 60) {
  if (navigator.userActivation?.hasBeenActive !== false) navigator.vibrate?.(vibrate);
  if (!prefs.sound) return;
  try {
    audio ??= new (window.AudioContext || window.webkitAudioContext)();
    audio.resume?.();
    const tone = audio.createOscillator(), gain = audio.createGain();
    tone.frequency.value = frequency;
    gain.gain.setValueAtTime(0.18, audio.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + duration);
    tone.connect(gain).connect(audio.destination);
    tone.start();
    tone.stop(audio.currentTime + duration);
  } catch { /* cues are optional */ }
}

let wake = null;
async function keepAwake(on) {
  try {
    if (on && !wake && document.visibilityState === "visible") {
      wake = await navigator.wakeLock?.request("screen") ?? null;
      wake?.addEventListener("release", () => { wake = null; });
    } else if (!on && wake) { await wake.release(); wake = null; }
  } catch { wake = null; }
}

const panel = node("section", undefined, "hold-timer");
panel.setAttribute("aria-label", "ביצוע הסט");
const dial = node("div", undefined, "dial");
const time = node("output", "0");
time.setAttribute("role", "timer");
const caption = node("span", "שניות");
dial.append(time, caption);
const note = node("p", "", "hold-note");
note.setAttribute("role", "status");
const action = node("button", "התחלת החזקה", "primary");
action.type = "button";
const stepper = node("div", undefined, "rep-stepper");
const stepButton = (text, change, label) => {
  const el = node("button", text, "secondary");
  el.type = "button";
  el.setAttribute("aria-label", label);
  el.addEventListener("click", () => {
    reps = Math.min(1000, Math.max(1, reps + change));
    time.textContent = String(reps);
  });
  return el;
};
stepper.append(stepButton("−", -1, "חזרה אחת פחות"), stepButton("+", 1, "חזרה אחת נוספת"));
const upcoming = node("p", "", "hold-next");
panel.append(dial, stepper, note, action, upcoming);
let reps = 0;
let repsFor = "";      // exercise and set the counter currently belongs to
let firstSide = null;  // seconds of the first side while the second is pending

const options = node("div", undefined, "player-options");
const toggle = (key, text) => {
  const label = node("label");
  const input = document.createElement("input");
  input.type = "checkbox";
  input.checked = Boolean(prefs[key]);
  input.addEventListener("change", () => { prefs[key] = input.checked; savePrefs(); });
  label.append(input, node("span", text));
  return label;
};
options.append(toggle("sound", "צלילים"), toggle("advance", "מעבר אוטומטי לתרגיל הבא אחרי המנוחה"));

let run = null;      // {startAt, target, announced, key}
let currentKey = "";

function current() {
  try {
    const workout = readWorkout(localStorage);
    if (!workout || workout.finishedAt) return null;
    const exercise = workout.exercises[workout.currentExercise];
    return { workout, exercise, info: LIBRARY[exercise.id], key: workout.id + ":" + workout.currentExercise };
  } catch { return null; }
}

function reset(message = "") {
  run = null;
  firstSide = null;
  action.textContent = "התחלת החזקה";
  dial.style.setProperty("--fill", "0");
  note.textContent = message;
}

function sync() {
  const state = current();
  keepAwake(Boolean(state) && !$("active-workout").hidden);
  panel.hidden = !state;
  if (!state) { reset(); return; }
  if (state.key !== currentKey) { currentKey = state.key; reset(); }
  const holds = state.info.unit === "sec";
  const open = state.exercise.completed.indexOf(false);
  const next = state.workout.exercises[state.workout.currentExercise + 1];
  upcoming.textContent = next ? "הבא: " + LIBRARY[next.id].name : "זה התרגיל האחרון באימון.";
  stepper.hidden = holds || open === -1;
  action.disabled = open === -1;
  if (open === -1) {
    run = null;
    firstSide = null;
    repsFor = "";
    dial.style.setProperty("--fill", "1");
    time.textContent = "✓";
    caption.textContent = "הושלם";
    action.textContent = "כל הסטים סומנו";
    return;
  }
  const target = parseInt(state.exercise.target, 10) || 0;
  if (!holds) {
    const slot = state.key + ":" + open;
    if (slot !== repsFor) { repsFor = slot; reps = target || 1; dial.style.setProperty("--fill", "0"); }
    time.textContent = String(reps);
    caption.textContent = state.info.perSide ? "חזרות לכל צד" : "חזרות";
    action.textContent = "סיום סט " + (open + 1);
  } else if (!run && firstSide === null) {
    dial.style.setProperty("--fill", "0");
    time.textContent = String(target);
    caption.textContent = state.info.perSide ? "שניות לכל צד" : "שניות";
    action.textContent = "התחלת החזקה";
  }
}

function frame() {
  if (!run) return;
  const elapsed = (Date.now() - run.startAt) / 1000;
  if (elapsed < 0) {
    const left = Math.ceil(-elapsed);
    time.textContent = String(left);
    caption.textContent = "מתכוננים";
    if (run.announced !== -left) { run.announced = -left; cue(440, 0.08, 30); }
    return;
  }
  const seconds = Math.floor(elapsed);
  time.textContent = String(seconds);
  caption.textContent = "להחזיק";
  dial.style.setProperty("--fill", String(run.target ? Math.min(1, elapsed / run.target) : 0));
  if (run.announced < 0) { run.announced = 0; cue(880, 0.2, 120); note.textContent = "עוצרים כשהטכניקה נשברת."; }
  if (run.target && seconds >= run.target && !run.reached) {
    run.reached = true;
    cue(1040, 0.35, [120, 80, 120]);
    note.textContent = "הגעתם ליעד של " + run.target + " שניות.";
  }
}

// Writes through the screen's own number field and checkbox, so validation and rest rules apply.
function record(value, message) {
  const state = current();
  const index = state?.exercise.completed.indexOf(false) ?? -1;
  const row = $("set-list").children[index];
  const field = row?.querySelector('input[type="number"]');
  const box = row?.querySelector('input[type="checkbox"]');
  if (!field || !box) return;
  note.textContent = message + " בסט " + (index + 1) + ". אפשר לתקן בשדה למטה.";
  field.value = String(value);
  field.dispatchEvent(new Event("change", { bubbles: true }));
  box.checked = true;
  box.dispatchEvent(new Event("change", { bubbles: true }));
}

function finishHold() {
  const elapsed = Math.floor((Date.now() - run.startAt) / 1000);
  const state = current();
  if (!state || state.key !== run.key) { reset(); return; }
  if (elapsed < 1) { reset("ההחזקה בוטלה ולא נרשמה."); sync(); return; }
  const seconds = Math.min(elapsed, 1000);
  if (state.info.perSide && firstSide === null) {
    run = null;
    firstSide = seconds;
    dial.style.setProperty("--fill", "0");
    action.textContent = "התחלת הצד השני";
    note.textContent = "צד ראשון: " + (seconds === 1 ? "שנייה אחת" : seconds + " שניות") + ". החליפו צד.";
    return;
  }
  // With two sides, the shorter one is what was achieved on each side.
  const value = firstSide === null ? seconds : Math.min(firstSide, seconds);
  reset();
  record(value, value === 1 ? "נרשמה שנייה אחת" : "נרשמו " + value + " שניות");
}

action.addEventListener("click", () => {
  if (run) { finishHold(); return; }
  const state = current();
  if (!state) return;
  if (state.info.unit !== "sec") { cue(660, 0.1, 50); record(reps, reps === 1 ? "נרשמה חזרה אחת" : "נרשמו " + reps + " חזרות"); return; }
  run = { startAt: Date.now() + COUNTDOWN * 1000, target: parseInt(state.exercise.target, 10) || 0, announced: null, key: state.key };
  action.textContent = "עצירה ורישום";
  note.textContent = "";
  cue(440, 0.08, 30);
});

const active = $("active-workout");
const anchor = document.querySelector(".workout-operations");
if (active && anchor) {
  anchor.before(panel);
  document.querySelector(".workout-footer")?.before(options);
  // React only to the workout screen's own updates; our panel writes would otherwise retrigger this forever.
  new MutationObserver(records => {
    if (records.some(record => !panel.contains(record.target) && !options.contains(record.target) &&
        ![...record.addedNodes].includes(panel) && ![...record.addedNodes].includes(options))) sync();
  }).observe(active, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["hidden"] });
  const announcement = $("rest-announcement");
  let restWas = "";
  new MutationObserver(() => {
    const text = announcement.textContent;
    if (text === restWas) return;
    restWas = text;
    if (!text.startsWith("המנוחה הסתיימה")) return;
    cue(880, 0.3, [150, 80, 150]);
    const state = current();
    if (prefs.advance && state && state.exercise.completed.every(Boolean) &&
        state.workout.currentExercise < state.workout.exercises.length - 1) $("next").click();
  }).observe(announcement, { childList: true, characterData: true, subtree: true });
  document.addEventListener("visibilitychange", sync);
  window.addEventListener("pageshow", () => setTimeout(sync, 0));
  setInterval(frame, 200);
  setTimeout(sync, 0);
}
