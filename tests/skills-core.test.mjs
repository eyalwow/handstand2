import test from "node:test";
import assert from "node:assert/strict";
import { LIBRARY } from "../vercel-app/training-core.js";
import { SKILL_KEY, SKILL_PATHS, readSkillMarks, setSkillMark, pathState, weekDays, weeklyTotals, totals, milestones } from "../vercel-app/skills-core.js";

const memory = (initial = {}) => {
  const data = new Map(Object.entries(initial));
  return { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) };
};

test("every skill step is a real exercise and paths go beyond the three analysed skills", () => {
  assert.ok(SKILL_PATHS.length >= 8);
  for (const skill of SKILL_PATHS) {
    assert.equal(new Set(skill.steps).size, skill.steps.length, skill.id);
    for (const id of skill.steps) assert.ok(Object.hasOwn(LIBRARY, id), skill.id + "/" + id);
  }
});

test("marks are saved under their own key, move the current step and can be undone", () => {
  const storage = memory();
  setSkillMark(storage, "planche", "highPlank", true);
  let state = pathState(SKILL_PATHS[1], readSkillMarks(storage));
  assert.equal(state.current, 1);
  assert.equal(state.doneCount, 1);
  setSkillMark(storage, "planche", "highPlank", false);
  state = pathState(SKILL_PATHS[1], readSkillMarks(storage));
  assert.equal(state.current, 0);
  assert.throws(() => setSkillMark(storage, "planche", "squat", true));
});

test("unreadable marks are not overwritten", () => {
  const storage = memory({ [SKILL_KEY]: "{\"version\":9}" });
  assert.throws(() => setSkillMark(storage, "planche", "highPlank", true));
  assert.equal(storage.getItem(SKILL_KEY), "{\"version\":9}");
});

test("activity, totals and milestones come only from saved sessions", () => {
  const today = new Date("2026-03-15T12:00:00");
  const sessions = [
    { id: "a", date: "2026-03-15T09:00:00", minutes: 20, exercises: ["push"], setResults: [{ id: "push", unit: "reps", completedSets: 3, values: [8, 9, null] }] },
    { id: "b", date: "2026-03-01T09:00:00", minutes: 30, exercises: ["pull", "nope"], setResults: [] },
    { id: "bad", date: "not a date" },
  ];
  assert.deepEqual(weekDays(sessions, today).map(day => day.total), [0, 0, 0, 0, 0, 0, 1]);
  assert.equal(weeklyTotals(sessions, today).reduce((n, week) => n + week.total, 0), 2);
  assert.deepEqual(totals(sessions), { sessions: 2, sets: 3, minutes: 50, exercises: 2 });
  const marks = { version: 1, done: {} };
  assert.deepEqual(milestones(sessions, marks).filter(item => item.earned).map(item => item.id), ["first", "record"]);
  assert.ok(milestones([], marks).every(item => !item.earned && item.value === 0));
});
