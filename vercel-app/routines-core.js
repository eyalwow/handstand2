// Saved routines and a weekly schedule. Own storage key; the workout and history stores keep their shape.
import { LIBRARY, generatePlan } from "./training-core.js";
import { ACTIVE_KEY, createWorkout, validateWorkout, readWorkout, readTraining, saveFinishedWorkout } from "./workout-core.js";

export const PLANS_KEY = "movalyt-routines-v1";
export const MAX_ROUTINES = 20;
export const MAX_ITEMS = 12;
export const emptyPlans = () => ({ version: 1, routines: [], week: Array(7).fill(null) });

const int = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;
const validItem = item => item && Object.hasOwn(LIBRARY, item.id) && int(item.sets, 1, 12) &&
  int(item.low, 1, 1000) && int(item.high, item.low, 1000) && int(item.rest, 0, 600);
const validRoutine = routine => routine && typeof routine.id === "string" && /^[\w-]{1,60}$/.test(routine.id) &&
  typeof routine.name === "string" && routine.name.trim().length > 0 && routine.name.length <= 48 &&
  Array.isArray(routine.items) && routine.items.length >= 1 && routine.items.length <= MAX_ITEMS &&
  routine.items.every(validItem) && new Set(routine.items.map(item => item.id)).size === routine.items.length;

export function readPlans(storage) {
  const raw = storage.getItem(PLANS_KEY);
  if (raw === null) return emptyPlans();
  const data = JSON.parse(raw);
  if (!data || data.version !== 1 || !Array.isArray(data.routines) || !data.routines.every(validRoutine) ||
      !Array.isArray(data.week) || data.week.length !== 7) throw new Error("Invalid saved routines");
  return data;
}
const write = (storage, data) => { storage.setItem(PLANS_KEY, JSON.stringify(data)); return data; };

export function saveRoutine(storage, routine) {
  const clean = { ...routine, name: String(routine.name ?? "").trim() };
  if (!validRoutine(clean)) throw new Error("Invalid routine");
  const data = readPlans(storage);
  const index = data.routines.findIndex(item => item.id === clean.id);
  if (index === -1 && data.routines.length >= MAX_ROUTINES) throw new Error("Too many routines");
  const routines = [...data.routines];
  if (index === -1) routines.push(clean); else routines[index] = clean;
  return write(storage, { ...data, routines });
}

export function deleteRoutine(storage, id) {
  const data = readPlans(storage);
  return write(storage, { ...data, routines: data.routines.filter(item => item.id !== id),
    week: data.week.map(slot => slot === "routine:" + id ? null : slot) });
}

export function setWeek(storage, week) {
  const data = readPlans(storage);
  const known = new Set(["plan:A", "plan:B", "plan:C", ...data.routines.map(item => "routine:" + item.id)]);
  if (!Array.isArray(week) || week.length !== 7) throw new Error("Invalid week");
  return write(storage, { ...data, week: week.map(slot => known.has(slot) ? slot : null) });
}

// A starting prescription for an exercise, read from the same defaults a single-exercise workout uses.
export function defaultItem(id) {
  const base = createWorkout({ exerciseId: id }, 0, "defaults").exercises[0];
  const numbers = (base.target.match(/\d+/g) ?? []).map(Number);
  const low = numbers[0] ?? (LIBRARY[id].unit === "sec" ? 10 : 6);
  return { id, sets: base.sets, low, high: Math.max(low, numbers[1] ?? low), rest: base.rest };
}

export function targetText(item) {
  const range = item.high > item.low ? item.low + "–" + item.high : String(item.low);
  return LIBRARY[item.id].unit === "sec" ? range + " שניות" : range;
}

export function routineMinutes(routine) {
  const seconds = routine.items.reduce((total, item) => {
    const info = LIBRARY[item.id];
    const work = (info.unit === "sec" ? item.high : item.high * 3) * (info.perSide ? 2 : 1);
    return total + item.sets * (work + item.rest);
  }, 0);
  return Math.max(1, Math.round(seconds / 60));
}

// Starting never replaces a workout that is still in progress.
export function startRoutine(storage, routine, now = Date.now(), id = globalThis.crypto.randomUUID()) {
  const active = readWorkout(storage);
  if (active && !active.finishedAt) return { started: false, reason: "active" };
  // A finished workout is kept for recovery; make sure it reached the history before replacing it.
  if (active) saveFinishedWorkout(storage, active);
  const training = readTraining(storage);
  const base = createWorkout({ goal: training.goal, level: training.level }, now, id);
  const workout = {
    ...base, name: routine.name,
    exercises: routine.items.map(item => ({ id: item.id, sets: item.sets, target: targetText(item), rest: item.rest,
      completed: Array(item.sets).fill(false), setValues: Array(item.sets).fill(null) })),
  };
  if (!validateWorkout(workout)) throw new Error("Invalid workout");
  storage.setItem(ACTIVE_KEY, JSON.stringify(workout));
  return { started: true, workout };
}

export function describeSlot(slot, plans, training) {
  if (!slot) return null;
  const [type, id] = slot.split(":");
  if (type === "plan") {
    const day = generatePlan(training.goal, training.level).find(item => item.id === id);
    return day ? { type, id, name: day.name, count: day.list.length,
      href: "./workout.html?" + new URLSearchParams({ start: "1", goal: training.goal, level: training.level, day: id }) } : null;
  }
  const routine = plans.routines.find(item => item.id === id);
  return routine ? { type, id, name: routine.name, count: routine.items.length, routine } : null;
}

// Current Sunday-to-Saturday week: scheduled days against days that have a saved workout.
export function weekAdherence(plans, sessions, today = new Date()) {
  const start = new Date(today);
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - start.getDay());
  const end = new Date(start);
  end.setDate(end.getDate() + 7);
  const trained = new Set(sessions.map(session => Date.parse(session?.date))
    .filter(at => at >= +start && at < +end).map(at => new Date(at).getDay()));
  const planned = plans.week.filter(Boolean).length;
  return { planned, done: trained.size, trained };
}
