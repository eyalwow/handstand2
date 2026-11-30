import { GOALS, LEVELS, LIBRARY, generatePlan } from "./training-core.js";

export const ACTIVE_KEY = "handstand-lab-active-workout-v1";
export const TRAINING_KEY = "handstand-lab-training-ui-v1";
const validDate = value => typeof value === "string" && Number.isFinite(Date.parse(value));
const validSelection = (items, id) => items.some(item => item.id === id);
const standalonePrescription = id => {
  const info=LIBRARY[id];
  return {id,sets:3,target:info.defaultTarget || (info.unit === "sec" ? "10–20 שניות" : "6–10"),rest:info.defaultRest ?? 75};
};

export function createWorkout({goal="handstand", level="beginner", day="A", exerciseId=null, exerciseIds=null, customName=""} = {}, now=Date.now(), id=globalThis.crypto.randomUUID()) {
  if (!validSelection(GOALS,goal)) goal = "handstand";
  if (!validSelection(LEVELS,level)) level = "beginner";
  const plan = generatePlan(goal,level);
  const workout = plan.find(item => item.id === day) || plan[0];
  const selectedIds = Array.isArray(exerciseIds)
    ? [...new Set(exerciseIds.filter(id => typeof id === "string" && Object.hasOwn(LIBRARY,id)))].slice(0,8)
    : [];
  const selectedList = selectedIds.map(id => {
    const prescribed = plan.find(item => item.id === workout.id)?.list.find(item => item.id === id) ??
      plan.flatMap(item => item.list).find(item => item.id === id);
    if (prescribed) return {...prescribed};
    const info = LIBRARY[id];
    return standalonePrescription(id);
  });
  const custom = selectedList.length > 0;
  const single = !custom && exerciseId && Object.hasOwn(LIBRARY,exerciseId) ? LIBRARY[exerciseId] : null;
  const list = custom ? selectedList : single ? [standalonePrescription(exerciseId)] : workout.list;
  const name = custom ? (typeof customName === "string" && customName.trim() ? customName.trim().slice(0,48) : "האימון האישי שלי") : single ? single.name : workout.name;
  return {
    version:1, id, goal, level, day:workout.id, name,
    startedAt:new Date(now).toISOString(), finishedAt:null, currentExercise:0, restEndsAt:null, restPausedRemaining:null,
    exercises:list.map(item => ({...item, completed:Array(item.sets).fill(false), setValues:Array(item.sets).fill(null)}))
  };
}

// Reject corrupt sessions without overwriting the original or silently resetting progress.
export function validateWorkout(value) {
  if (!value || value.version !== 1 || typeof value.id !== "string" || !value.id || value.id.length > 100 ||
      !validSelection(GOALS,value.goal) || !validSelection(LEVELS,value.level) || !["A","B","C"].includes(value.day) ||
      typeof value.name !== "string" || value.name.length > 200 || !validDate(value.startedAt) ||
      !(value.finishedAt === null || (validDate(value.finishedAt) && Date.parse(value.finishedAt) >= Date.parse(value.startedAt))) ||
      !(value.restEndsAt === null || (Number.isFinite(value.restEndsAt) && value.restEndsAt >= 0)) ||
      !(value.restPausedRemaining === undefined || value.restPausedRemaining === null || (Number.isInteger(value.restPausedRemaining) && value.restPausedRemaining > 0 && value.restPausedRemaining <= 600)) ||
      (Number.isInteger(value.restPausedRemaining) && value.restEndsAt !== null) ||
      !Array.isArray(value.exercises) || !value.exercises.length || value.exercises.length > 18 ||
      !Number.isInteger(value.currentExercise) || value.currentExercise < 0 || value.currentExercise >= value.exercises.length) return null;
  if (!value.exercises.every(ex => ex && Object.hasOwn(LIBRARY,ex.id) && Number.isInteger(ex.sets) && ex.sets > 0 && ex.sets <= 12 &&
      typeof ex.target === "string" && ex.target.length < 100 && Number.isFinite(ex.rest) && ex.rest >= 0 && ex.rest <= 600 &&
      Array.isArray(ex.completed) && ex.completed.length === ex.sets && ex.completed.every(done => typeof done === "boolean") &&
      (ex.setValues === undefined || (Array.isArray(ex.setValues) && ex.setValues.length === ex.sets &&
        ex.setValues.every(value => value === null || (Number.isInteger(value) && value >= 1 && value <= 1000)))))) return null;
  if (new Set(value.exercises.map(ex => ex.id)).size !== value.exercises.length) return null;
  return value;
}

export function workoutSummary(workout, now=Date.now()) {
  const setResults = workout.exercises.map(ex => {
    const values = ex.setValues ?? Array(ex.sets).fill(null);
    const unit = LIBRARY[ex.id].unit;
    const unitLabel = LIBRARY[ex.id].perSide
      ? unit === "sec" ? "שניות לכל צד" : "חזרות לכל רגל"
      : unit === "sec" ? "שניות" : "חזרות";
    return {
      id:ex.id, completedSets:ex.completed.filter(Boolean).length, plannedSets:ex.sets, target:ex.target,
      unit, unitLabel,
      values:values.map((value,index) => ex.completed[index] && Number.isInteger(value) ? value : null)
    };
  });
  return {
    setResults,
    completedSets:setResults.reduce((sum,ex) => sum + ex.completedSets,0),
    totalSets:setResults.reduce((sum,ex) => sum + ex.plannedSets,0),
    completedExercises:setResults.filter(ex => ex.completedSets === ex.plannedSets).length,
    totalExercises:setResults.length,
    seconds:Math.max(0,Math.floor(((workout.finishedAt ? Date.parse(workout.finishedAt) : now) - Date.parse(workout.startedAt))/1000))
  };
}

export function changeWorkout(workout, action, now=Date.now()) {
  if (workout.finishedAt) return workout;
  const next = structuredClone(workout);
  const exercise = next.exercises[next.currentExercise];
  if (action.type === "set") {
    if (!Number.isInteger(action.index) || action.index < 0 || action.index >= exercise.sets || typeof action.done !== "boolean") throw new Error("Invalid set");
    exercise.completed[action.index] = action.done;
    if (action.done && action.startRest && exercise.rest > 0) {
      next.restEndsAt = now + exercise.rest * 1000;
      next.restPausedRemaining = null;
    }
  } else if (action.type === "set-value") {
    if (!Number.isInteger(action.index) || action.index < 0 || action.index >= exercise.sets ||
        !(action.value === null || (Number.isInteger(action.value) && action.value >= 1 && action.value <= 1000))) throw new Error("Invalid set value");
    if (!exercise.setValues) exercise.setValues = Array(exercise.sets).fill(null);
    exercise.setValues[action.index] = action.value;
  } else if (action.type === "exercise") {
    if (!Number.isInteger(action.index) || action.index < 0 || action.index >= next.exercises.length) throw new Error("Invalid exercise");
    next.currentExercise = action.index;
  } else if (action.type === "rest") {
    next.restEndsAt = now + exercise.rest*1000;
    next.restPausedRemaining = null;
  } else if (action.type === "pause-rest") {
    const remaining = remainingRest(workout,now);
    if (workout.restEndsAt !== null && remaining > 0) {
      next.restPausedRemaining = remaining;
      next.restEndsAt = null;
    }
  } else if (action.type === "resume-rest") {
    if (Number.isInteger(workout.restPausedRemaining)) {
      next.restEndsAt = now + workout.restPausedRemaining*1000;
      next.restPausedRemaining = null;
    }
  } else if (action.type === "skip-rest") {
    next.restEndsAt = null;
    next.restPausedRemaining = null;
  } else if (action.type === "finish") {
    if (!workoutSummary(next,now).completedSets) throw new Error("Complete at least one set");
    next.finishedAt = new Date(Math.max(now,Date.parse(next.startedAt))).toISOString();
    next.restEndsAt = null;
    next.restPausedRemaining = null;
  } else throw new Error("Invalid action");
  return next;
}

export function remainingRest(workout, now=Date.now()) {
  if (Number.isInteger(workout.restPausedRemaining)) return workout.restPausedRemaining;
  return workout.restEndsAt === null ? 0 : Math.max(0,Math.ceil((workout.restEndsAt-now)/1000));
}

export function readTraining(storage) {
  const raw = storage.getItem(TRAINING_KEY);
  if (raw === null) return {goal:"handstand",level:"beginner",day:"A",sessions:[]};
  const data = JSON.parse(raw);
  if (!data || typeof data !== "object" || Array.isArray(data) || !Array.isArray(data.sessions)) throw new Error("Invalid training history");
  return data;
}

export function readWorkout(storage) {
  const raw = storage.getItem(ACTIVE_KEY);
  if (raw === null) return null;
  const value = validateWorkout(JSON.parse(raw));
  if (!value) throw new Error("Invalid saved workout");
  return value;
}

export function saveWorkout(storage, workout) {
  if (!validateWorkout(workout)) throw new Error("Invalid workout");
  storage.setItem(ACTIVE_KEY,JSON.stringify(workout));
}

// Keep the finished session available for recovery and summary until the next explicit start.
// Retry after an interrupted history write never duplicates the session.
export function saveFinishedWorkout(storage, workout) {
  if (!workout.finishedAt || !validateWorkout(workout)) throw new Error("Invalid finished workout");
  const data = readTraining(storage);
  if (data.sessions.some(item => item && item.id === workout.id)) return;
  const summary = workoutSummary(workout);
  const record = {
    id:workout.id, date:workout.finishedAt, startedAt:workout.startedAt,
    name:workout.name, goal:workout.goal, level:workout.level, day:workout.day,
    minutes:Math.round(summary.seconds/60),
    exercises:summary.setResults.filter(ex => ex.completedSets > 0).map(ex => ex.id),
    setResults:summary.setResults
  };
  storage.setItem(TRAINING_KEY,JSON.stringify({...data,sessions:[...data.sessions,record]}));
}


// Saved workout values are self reported. Use the best set within each session.
export function exerciseRecords(sessions) {
  const sorted = sessions.filter(session => Number.isFinite(Date.parse(session?.date)))
    .sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
  const records = new Map();
  for (const session of sorted) {
    if (!Array.isArray(session.setResults)) continue;
    const measured = new Set();
    for (const result of session.setResults) {
      if (!result || !Object.hasOwn(LIBRARY, result.id) || measured.has(result.id)) continue;
      const info = LIBRARY[result.id];
      if (info.unit !== result.unit || !Array.isArray(result.values) ||
          !Number.isInteger(result.completedSets) || result.completedSets < 1) continue;
      const values = result.values.filter(value => Number.isInteger(value) && value >= 1 && value <= 1000);
      if (!values.length || values.length > result.completedSets) continue;
      measured.add(result.id);
      const best = values.reduce((highest, value) => Math.max(highest, value), 0);
      const entry = records.get(result.id);
      const attempt = {date:session.date, best};
      if (entry) {
        entry.best = Math.max(entry.best, best);
        entry.attempts.push(attempt);
      } else {
        const unit = info.unit === "sec" ? (info.perSide ? "שניות לכל צד" : "שניות")
          : (info.perSide ? "חזרות לכל רגל" : "חזרות");
        records.set(result.id, {id:result.id, info, unit, latest:best, best, attempts:[attempt]});
      }
    }
  }
  return [...records.values()];
}
