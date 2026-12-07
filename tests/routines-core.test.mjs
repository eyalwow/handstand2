import test from "node:test";
import assert from "node:assert/strict";
import { PLANS_KEY, readPlans, saveRoutine, deleteRoutine, setWeek, defaultItem, targetText, startRoutine,
  describeSlot, weekAdherence, routineMinutes } from "../vercel-app/routines-core.js";
import { ACTIVE_KEY, readWorkout } from "../vercel-app/workout-core.js";
import { LIBRARY } from "../vercel-app/training-core.js";

const storage = (data = {}) => ({
  getItem: key => (key in data ? data[key] : null),
  setItem: (key, value) => { data[key] = String(value); },
  data,
});
const routine = (id = "r1") => ({ id, name: "  דחיפה  ", items: [defaultItem("push"), defaultItem("plank")] });

test("every exercise has a valid default prescription", () => {
  for (const id of Object.keys(LIBRARY)) {
    const item = defaultItem(id);
    assert.ok(item.sets >= 1 && item.low >= 1 && item.high >= item.low && item.rest >= 0, id);
    assert.equal(targetText(item).includes("שניות"), LIBRARY[id].unit === "sec", id);
  }
});

test("routines are saved, trimmed, updated and removed together with their scheduled days", () => {
  const store = storage();
  saveRoutine(store, routine());
  assert.equal(readPlans(store).routines[0].name, "דחיפה");
  saveRoutine(store, { ...routine(), name: "דחיפה 2" });
  assert.equal(readPlans(store).routines.length, 1);
  setWeek(store, ["routine:r1", null, "plan:B", "routine:missing", null, null, null]);
  assert.deepEqual(readPlans(store).week.slice(0, 4), ["routine:r1", null, "plan:B", null]);
  assert.ok(routineMinutes(readPlans(store).routines[0]) > 0);
  deleteRoutine(store, "r1");
  assert.deepEqual(readPlans(store).week.slice(0, 3), [null, null, "plan:B"]);
  assert.throws(() => saveRoutine(store, { id: "x", name: "", items: [] }));
});

test("unreadable saved routines are reported and left untouched", () => {
  const store = storage({ [PLANS_KEY]: "{broken" });
  assert.throws(() => readPlans(store));
  assert.throws(() => saveRoutine(store, routine()));
  assert.equal(store.data[PLANS_KEY], "{broken");
});

test("a routine starts as a valid workout and never replaces one in progress", () => {
  const store = storage();
  const item = { id: "push", sets: 5, low: 4, high: 4, rest: 30 };
  const first = startRoutine(store, { id: "r1", name: "שלי", items: [item] }, Date.now(), "w1");
  assert.equal(first.started, true);
  const saved = readWorkout(store);
  assert.deepEqual([saved.name, saved.exercises[0].sets, saved.exercises[0].target, saved.exercises[0].rest], ["שלי", 5, "4", 30]);
  const before = store.data[ACTIVE_KEY];
  assert.deepEqual(startRoutine(store, routine("r2"), Date.now(), "w2"), { started: false, reason: "active" });
  assert.equal(store.data[ACTIVE_KEY], before);
});

test("a finished workout reaches the history before a routine replaces it", () => {
  const store = storage();
  startRoutine(store, { id: "r1", name: "ראשון", items: [defaultItem("push")] }, Date.now(), "w1");
  const done = readWorkout(store);
  done.exercises[0].completed[0] = true;
  done.finishedAt = new Date().toISOString();
  store.setItem(ACTIVE_KEY, JSON.stringify(done));
  assert.equal(startRoutine(store, routine("r2"), Date.now(), "w2").started, true);
  const history = JSON.parse(store.data["handstand-lab-training-ui-v1"]).sessions;
  assert.deepEqual(history.map(session => session.id), ["w1"]);
});

test("schedule slots resolve and weekly adherence counts distinct trained days", () => {
  const training = { goal: "strength", level: "beginner" };
  const plans = { version: 1, routines: [], week: ["plan:A", null, "plan:B", null, null, null, null] };
  assert.match(describeSlot("plan:B", plans, training).href, /day=B/);
  assert.equal(describeSlot("routine:gone", plans, training), null);
  const monday = new Date(2026, 11, 7, 12);
  const sessions = [new Date(2026, 11, 6, 9), new Date(2026, 11, 6, 20), new Date(2026, 11, 7, 8), new Date(2026, 10, 30, 8)]
    .map(date => ({ date: date.toISOString() }));
  const week = weekAdherence(plans, sessions, monday);
  assert.deepEqual([week.planned, week.done], [2, 2]);
});
