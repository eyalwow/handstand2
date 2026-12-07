// Skill paths, self-reported marks, weekly activity and milestones. Pure functions over existing records.
import { LIBRARY } from "./training-core.js";
import { exerciseRecords } from "./workout-core.js";

export const SKILL_KEY = "movalyt-skill-progress-v1";

const path = (id, title, goal, steps, analysis = null) => Object.freeze({ id, title, goal, steps: Object.freeze(steps), analysis });

// Order is a suggested practice order, not a medical or coaching clearance.
export const SKILL_PATHS = Object.freeze([
  path("handstand", "עמידת ידיים", "איזון חופשי", ["wallBackHandstand", "wall", "toePullWall", "handstandWeightShift", "freeHandstand"], "handstand"),
  path("planche", "פלאנץ׳", "החזקה אופקית על הידיים", ["highPlank", "plancheLean", "plancheTuck", "plancheAdvTuck", "plancheSingleLeg", "plancheStraddle", "plancheFull"], "planche"),
  path("front-lever", "פרונט לבר", "החזקה אופקית בתלייה", ["activeHang", "frontLeverTuck", "frontLeverAdvTuck", "frontLeverSingleLeg", "frontLeverStraddle", "frontLeverFull"], "front-lever"),
  path("pull", "מתח", "מתח מלא בשליטה", ["activeHang", "row", "pullAssisted", "negativePull", "pull"]),
  path("push", "שכיבות סמיכה", "דחיפה חזקה מהרצפה", ["highPlank", "inclinePush", "push", "diamond", "pike"]),
  path("dip", "מקבילים", "דיפס מלאים", ["dipAssisted", "dip"]),
  path("core", "ליבה", "קו גוף יציב", ["plank", "sidePlank", "hollow", "hangingKnee"]),
  path("legs", "רגליים", "כוח ושליטה", ["bridge", "squat", "lunge", "split", "calf"]),
]);

export function readSkillMarks(storage) {
  const raw = storage.getItem(SKILL_KEY);
  if (raw === null) return { version: 1, done: {} };
  const data = JSON.parse(raw);
  if (!data || data.version !== 1 || !data.done || typeof data.done !== "object" || Array.isArray(data.done)) throw new Error("Invalid skill marks");
  return data;
}

export const stepKey = (pathId, exerciseId) => pathId + "/" + exerciseId;

export function setSkillMark(storage, pathId, exerciseId, done, now = new Date()) {
  const found = SKILL_PATHS.find(item => item.id === pathId);
  if (!found || !found.steps.includes(exerciseId)) throw new Error("Unknown step");
  const data = readSkillMarks(storage);
  const next = { ...data, done: { ...data.done } };
  if (done) next.done[stepKey(pathId, exerciseId)] = now.toISOString();
  else delete next.done[stepKey(pathId, exerciseId)];
  storage.setItem(SKILL_KEY, JSON.stringify(next));
  return next;
}

// The current step is the first one the athlete has not marked. Nothing is unlocked automatically.
export function pathState(skill, marks, records = []) {
  const best = new Map(records.map(record => [record.id, record]));
  const steps = skill.steps.map(id => ({
    id, info: LIBRARY[id],
    done: Boolean(marks.done[stepKey(skill.id, id)]),
    record: best.get(id) ?? null,
  }));
  const current = steps.findIndex(step => !step.done);
  const doneCount = steps.filter(step => step.done).length;
  return { ...skill, steps, current, doneCount, complete: current === -1 };
}

const dayStart = date => { const value = new Date(date); value.setHours(0, 0, 0, 0); return value; };

export function weekDays(sessions, today = new Date(), count = 7) {
  const start = dayStart(today);
  return Array.from({ length: count }, (_, index) => {
    const date = new Date(start);
    date.setDate(date.getDate() - (count - 1 - index));
    const total = sessions.filter(session => Number.isFinite(Date.parse(session?.date)) && +dayStart(session.date) === +date).length;
    return { date, total };
  });
}

export function weeklyTotals(sessions, today = new Date(), weeks = 8) {
  const end = dayStart(today);
  end.setDate(end.getDate() + 1);
  return Array.from({ length: weeks }, (_, index) => {
    const from = new Date(end), to = new Date(end);
    from.setDate(from.getDate() - 7 * (weeks - index));
    to.setDate(to.getDate() - 7 * (weeks - index - 1));
    const total = sessions.filter(session => { const at = Date.parse(session?.date); return at >= +from && at < +to; }).length;
    return { from, total };
  });
}

export function totals(sessions) {
  const valid = sessions.filter(session => Number.isFinite(Date.parse(session?.date)));
  const sum = pick => valid.reduce((total, session) => total + pick(session), 0);
  return {
    sessions: valid.length,
    sets: sum(session => Array.isArray(session.setResults) ? session.setResults.reduce((n, r) => n + (Number.isInteger(r?.completedSets) ? r.completedSets : 0), 0) : 0),
    minutes: sum(session => Number.isFinite(session.minutes) && session.minutes > 0 ? session.minutes : 0),
    exercises: new Set(valid.flatMap(session => Array.isArray(session.exercises) ? session.exercises.filter(id => Object.hasOwn(LIBRARY, id)) : [])).size,
  };
}

// Milestones come only from saved records; locked ones show how far the athlete is.
export function milestones(sessions, marks) {
  const sum = totals(sessions);
  const records = exerciseRecords(sessions);
  const make = (id, title, value, goal) => ({ id, title, value: Math.min(value, goal), goal, earned: value >= goal });
  return [
    make("first", "אימון ראשון נשמר", sum.sessions, 1),
    make("ten", "עשרה אימונים", sum.sessions, 10),
    make("fifty", "חמישים אימונים", sum.sessions, 50),
    make("sets100", "מאה סטים", sum.sets, 100),
    make("variety", "עשרה תרגילים שונים", sum.exercises, 10),
    make("record", "תוצאה מדודה ראשונה", records.length, 1),
    make("step", "שלב ראשון במסלול סקיל", Object.keys(marks.done).length, 1),
    make("steps5", "חמישה שלבים במסלולים", Object.keys(marks.done).length, 5),
  ];
}
