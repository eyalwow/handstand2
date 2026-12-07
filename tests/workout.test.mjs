import {exerciseSteps,planGuides} from '../vercel-app/exercise-steps.js';
import { FITNESS_ART, FITNESS_WORKOUT, fitnessFigure } from "../vercel-app/fitness-art.js";
import test from "node:test";
import { legacyText, searchLabels, translate } from "../vercel-app/i18n.js";
const hebrew = {t: (key, values) => translate("he", key, values), legacyText: text => text, searchLabels, intl:"he-IL", dir:"rtl"};
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import vm from "node:vm";
import { GOALS, LEVELS, LIBRARY, generatePlan } from "../vercel-app/training-core.js";
import * as core from "../vercel-app/workout-core.js";
import { CATEGORIES, EXERCISES, FILTER_LEVELS, normalizeSearch, searchExercises } from "../vercel-app/exercise-library.js";
import { progressionFor } from "../vercel-app/exercise-progressions.js";
import { anatomySlugs, illustrationSlugs, schematicExerciseIds } from "../vercel-app/exercise-media.js";
import { WORKOUT_MEDIA, createSchematic, renderWorkoutMedia } from "../vercel-app/workout-media.js";

const now = Date.parse("2026-10-27T08:00:00Z");
class Storage {
  values = new Map();
  failKey = null;
  getItem(key) { return this.values.get(key) ?? null; }
  setItem(key,value) {
    if (key === this.failKey) throw new Error("quota exceeded");
    this.values.set(key,String(value));
  }
}
const fresh = (selection={}) => core.createWorkout(selection,now,"test-session");
const marked = workout => core.changeWorkout(workout,{type:"set",index:0,done:true},now);
const finish = workout => core.changeWorkout(workout,{type:"finish"},now+91000);

test("all 27 plan choices have resumable prescriptions and an exact asset or schematic for every exercise", () => {
  for (const goal of GOALS) for (const level of LEVELS) for (const day of ["A","B","C"]) {
    const workout = fresh({goal:goal.id,level:level.id,day});
    assert.ok(core.validateWorkout(workout));
    assert.deepEqual(workout.exercises.map(ex=>ex.id),generatePlan(goal.id,level.id).find(ex=>ex.id===day).list.map(ex=>ex.id));
    for (const ex of workout.exercises) {
      assert.ok(ex.completed.every(done=>done===false));
      const media = WORKOUT_MEDIA[ex.id];
      assert.ok(media,ex.id);
      if (media.slug) assert.ok(existsSync(new URL("../vercel-app/assets/exercises/"+media.slug+"/frame-1.svg",import.meta.url)));
      else assert.equal(media.pose,ex.id);
    }
  }
  assert.equal(fresh({goal:"unknown",level:"unknown",day:"unknown"}).day,"A");
});

test("custom workouts preserve selected order, reuse plan prescriptions, and cap the exercise list", () => {
  const custom = fresh({goal:"handstand",level:"beginner",day:"A",exerciseIds:["wrist","wall","push","wall","invalid"],customName:"  Shoulder day  "});
  assert.equal(custom.name,"Shoulder day");
  assert.deepEqual(custom.exercises.map(ex=>ex.id),["wrist","wall","push"]);
  assert.equal(custom.exercises[1].target,"10–20 שניות");
  assert.equal(custom.exercises[1].sets,3);
  assert.equal(core.validateWorkout(custom),custom);
  const many = fresh({exerciseIds:Object.keys(LIBRARY)});
  assert.equal(many.exercises.length,8);
  assert.equal(fresh({exerciseIds:["invalid"]}).exercises.length,5);
  assert.equal(fresh({exerciseId:"wall",exerciseIds:["push"]}).exercises[0].id,"push");
  const skill = fresh({exerciseIds:["plancheSingleLeg","frontLeverFull"]});
  assert.deepEqual(skill.exercises.map(ex=>ex.id),["plancheSingleLeg","frontLeverFull"]);
  assert.equal(core.workoutSummary(skill).setResults[0].unitLabel,"שניות לכל צד");
  assert.equal(core.validateWorkout(skill),skill);
  const advanced = fresh({exerciseId:"frontLeverFull"});
  assert.equal(advanced.exercises[0].target,"1–3 שניות");
  assert.equal(advanced.exercises[0].rest,150);
});

test("set completion is reversible, preserves the original, and navigation never marks skipped work", () => {
  const original = fresh();
  let workout = marked(original);
  assert.equal(original.exercises[0].completed[0],false);
  assert.equal(core.workoutSummary(workout).completedSets,1);
  workout = core.changeWorkout(workout,{type:"exercise",index:4},now);
  assert.equal(core.workoutSummary(workout).completedSets,1);
  assert.equal(core.workoutSummary(workout).completedExercises,0);
  workout = core.changeWorkout(workout,{type:"exercise",index:0},now);
  workout = core.changeWorkout(workout,{type:"set",index:0,done:false},now);
  assert.equal(core.workoutSummary(workout).completedSets,0);
  assert.throws(()=>core.changeWorkout(workout,{type:"exercise",index:5}));
  assert.throws(()=>core.changeWorkout(workout,{type:"set",index:99,done:true}));
  assert.throws(()=>finish(workout));
});

test("refresh restores sets, exercise position, and an absolute rest deadline including background time", () => {
  const storage = new Storage();
  let workout = marked(fresh());
  workout = core.changeWorkout(workout,{type:"exercise",index:1},now);
  workout = core.changeWorkout(workout,{type:"rest"},now);
  core.saveWorkout(storage,workout);
  const restored = core.readWorkout(storage);
  assert.deepEqual(restored,workout);
  assert.equal(core.remainingRest(restored,now+21000),54);
  assert.equal(core.remainingRest(restored,now+75001),0);
  assert.equal(core.remainingRest(core.changeWorkout(restored,{type:"skip-rest"},now),now),0);
  assert.equal(core.remainingRest(core.changeWorkout(restored,{type:"rest"},now+90000),now+90000),75);
});

test("rest timer pauses, survives reload without counting paused time, resumes and resets", () => {
  const storage = new Storage();
  const prepared = core.changeWorkout(fresh(), {type:"exercise",index:1}, now);
  const running = core.changeWorkout(prepared, {type:"rest"}, now);
  assert.equal(core.remainingRest(running, now + 21000), 54);
  const paused = core.changeWorkout(running, {type:"pause-rest"}, now + 21000);
  assert.equal(paused.restEndsAt, null);
  assert.equal(paused.restPausedRemaining, 54);
  assert.equal(core.remainingRest(paused, now + 200000), 54);
  core.saveWorkout(storage, paused);
  const restored = core.readWorkout(storage);
  assert.deepEqual(restored, paused);
  const resumed = core.changeWorkout(restored, {type:"resume-rest"}, now + 200000);
  assert.equal(resumed.restPausedRemaining, null);
  assert.equal(core.remainingRest(resumed, now + 200000), 54);
  assert.equal(core.remainingRest(resumed, now + 221000), 33);
  const restarted = core.changeWorkout(paused, {type:"rest"}, now + 250000);
  assert.equal(restarted.restPausedRemaining, null);
  assert.equal(core.remainingRest(restarted, now + 250000), 75);
  const skipped = core.changeWorkout(paused, {type:"skip-rest"}, now + 250000);
  assert.equal(skipped.restPausedRemaining, null);
  assert.equal(core.remainingRest(skipped, now + 250000), 0);
});

test("rest timer state validates old saved sessions and rejects inconsistent pause data", () => {
  const legacy = fresh();
  delete legacy.restPausedRemaining;
  assert.equal(core.validateWorkout(legacy), legacy);
  const storage = new Storage();
  storage.setItem(core.ACTIVE_KEY, JSON.stringify(legacy));
  assert.deepEqual(core.readWorkout(storage), legacy);
  const running = core.changeWorkout(fresh(), {type:"rest"}, now);
  const invalid = structuredClone(running);
  invalid.restPausedRemaining = 12;
  assert.equal(core.validateWorkout(invalid), null);
  const invalidDuration = structuredClone(fresh());
  invalidDuration.restPausedRemaining = 601;
  assert.equal(core.validateWorkout(invalidDuration), null);
  const expired = core.changeWorkout(running, {type:"pause-rest"}, now + 100000);
  assert.equal(expired.restPausedRemaining, null);
  assert.equal(core.remainingRest(expired, now + 100000), 0);
});

test("repetition and hold measurements validate, survive reload, and follow completed sets into history", () => {
  const hold = core.createWorkout({exerciseId:"wall"},now,"hold-session");
  const reps = core.createWorkout({exerciseId:"push"},now,"reps-session");
  assert.deepEqual(hold.exercises[0].setValues,[null,null,null]);
  assert.equal(core.workoutSummary(hold).setResults[0].unit,"sec");
  assert.equal(core.workoutSummary(reps).setResults[0].unit,"reps");
  assert.equal(core.workoutSummary(core.createWorkout({exerciseId:"lunge"},now,"lunge-session")).setResults[0].unitLabel,"חזרות לכל רגל");
  assert.equal(core.workoutSummary(core.createWorkout({exerciseId:"sidePlank"},now,"side-plank-session")).setResults[0].unitLabel,"שניות לכל צד");
  let workout = core.changeWorkout(hold,{type:"set-value",index:0,value:18},now);
  workout = core.changeWorkout(workout,{type:"set",index:0,done:true},now);
  const storage = new Storage();
  core.saveWorkout(storage,workout);
  const restored = core.readWorkout(storage);
  assert.deepEqual(restored.exercises[0].setValues,[18,null,null]);
  assert.deepEqual(core.workoutSummary(restored).setResults[0].values,[18,null,null]);
  assert.throws(()=>core.changeWorkout(restored,{type:"set-value",index:0,value:0},now));
  assert.throws(()=>core.changeWorkout(restored,{type:"set-value",index:0,value:1001},now));
  assert.throws(()=>core.changeWorkout(restored,{type:"set-value",index:0,value:1.5},now));
  const undone = core.changeWorkout(restored,{type:"set",index:0,done:false},now);
  assert.deepEqual(core.workoutSummary(undone).setResults[0].values,[null,null,null]);
  assert.deepEqual(undone.exercises[0].setValues,[18,null,null]);
  const finished = finish(restored);
  core.saveFinishedWorkout(storage,finished);
  assert.deepEqual(core.readTraining(storage).sessions[0].setResults[0].values,[18,null,null]);
  let repWorkout = core.changeWorkout(reps,{type:"set-value",index:0,value:8},now);
  repWorkout = core.changeWorkout(repWorkout,{type:"set",index:0,done:true},now);
  assert.deepEqual(core.workoutSummary(repWorkout).setResults[0].values,[8,null,null]);
  assert.equal(core.validateWorkout(restored),restored);
  const legacy = fresh();
  delete legacy.exercises[0].setValues;
  assert.equal(core.validateWorkout(legacy),legacy);
  assert.deepEqual(core.workoutSummary(legacy).setResults[0].values,Array(legacy.exercises[0].sets).fill(null));
  const invalid = structuredClone(fresh());
  invalid.exercises[0].setValues=[0,null,null];
  assert.equal(core.validateWorkout(invalid),null);
});

test("partial finish records only completed sets and preserves all legacy histories and unrelated data", () => {
  const storage = new Storage();
  const legacy = {date:"2026-10-26T08:00:00Z",name:"legacy",exercises:["push"]};
  storage.setItem(core.TRAINING_KEY,JSON.stringify({goal:"general",level:"advanced",day:"C",sessions:[legacy],futureField:{keep:true}}));
  storage.setItem("handstand-lab-workouts-v1","older history");
  storage.setItem("handstand-lab-analyses-v1","analysis");
  const workout = finish(marked(fresh()));
  core.saveWorkout(storage,workout);
  core.saveFinishedWorkout(storage,workout);
  core.saveFinishedWorkout(storage,core.readWorkout(storage));
  const data = core.readTraining(storage);
  assert.equal(data.sessions.length,2);
  assert.deepEqual(data.sessions[0],legacy);
  assert.deepEqual(data.futureField,{keep:true});
  assert.equal(data.goal,"general");
  const record = data.sessions[1];
  assert.deepEqual(record.exercises,["wrist"]);
  assert.equal(record.setResults[0].completedSets,1);
  assert.equal(record.setResults[1].completedSets,0);
  assert.equal(record.minutes,2);
  assert.equal(core.workoutSummary(workout).seconds,91);
  assert.equal(core.workoutSummary(workout).completedExercises,0);
  assert.equal(storage.getItem("handstand-lab-workouts-v1"),"older history");
  assert.equal(storage.getItem("handstand-lab-analyses-v1"),"analysis");
  assert.equal(core.changeWorkout(workout,{type:"set",index:0,done:false}),workout);
});

test("history quota failures retain the finished session and retry saves it exactly once", () => {
  const storage = new Storage();
  const workout = finish(marked(fresh()));
  core.saveWorkout(storage,workout);
  storage.failKey = core.TRAINING_KEY;
  assert.throws(()=>core.saveFinishedWorkout(storage,workout));
  assert.deepEqual(core.readWorkout(storage),workout);
  assert.equal(storage.getItem(core.TRAINING_KEY),null);
  storage.failKey = null;
  core.saveFinishedWorkout(storage,core.readWorkout(storage));
  core.saveFinishedWorkout(storage,core.readWorkout(storage));
  assert.equal(core.readTraining(storage).sessions.length,1);
});

test("invalid saved data and failed active writes never replace a previously saved session", () => {
  const storage = new Storage();
  const workout = fresh();
  core.saveWorkout(storage,workout);
  const original = storage.getItem(core.ACTIVE_KEY);
  storage.failKey = core.ACTIVE_KEY;
  assert.throws(()=>core.saveWorkout(storage,marked(workout)));
  assert.equal(storage.getItem(core.ACTIVE_KEY),original);
  storage.failKey = null;
  for (const mutation of [
    w=>{w.currentExercise=-1;},w=>{w.exercises[0].completed=["yes"];},
    w=>{w.exercises[0].id="constructor";},w=>{w.restEndsAt="tomorrow";},
    w=>{w.startedAt="invalid";},w=>{w.exercises=[];},w=>{w.version=2;}
  ]) {
    const invalid = structuredClone(workout);
    mutation(invalid);
    storage.setItem(core.ACTIVE_KEY,JSON.stringify(invalid));
    const raw = storage.getItem(core.ACTIVE_KEY);
    assert.throws(()=>core.readWorkout(storage));
    assert.equal(storage.getItem(core.ACTIVE_KEY),raw);
  }
  storage.setItem(core.TRAINING_KEY,"not JSON");
  assert.throws(()=>core.saveFinishedWorkout(storage,finish(marked(workout))));
  assert.equal(storage.getItem(core.TRAINING_KEY),"not JSON");
});

// Small DOM/event harness runs the actual screen controller, with real workout/storage logic.
class Element {
  children=[]; listeners={}; attributes={}; dataset={}; hidden=false; disabled=false;
  textContent=""; value=""; checked=false; open=false;
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children=[...children]; }
  setAttribute(key,value) { this.attributes[key]=String(value); }
  toggleAttribute(key,force) { if (force) this.attributes[key]=""; else delete this.attributes[key]; }
  querySelectorAll(selector) { const inputs=[]; const checkedOnly=selector==="input:checked"; const visit=el=>{ if (el.type==="checkbox" && (!checkedOnly || el.checked)) inputs.push(el); for (const child of el.children) visit(child); }; visit(this); return inputs; }
  addEventListener(event,fn) { (this.listeners[event]??=[]).push(fn); }
  focus() { this.focused=true; }
  showModal() { this.open=true; }
  close() { this.open=false; }
  async fire(type) {
    if (this.disabled) return;
    for (const fn of this.listeners[type]??[]) await fn({target:this});
    await Promise.resolve(); await Promise.resolve();
  }
}
function screen(storage,search="") {
  const html = readFileSync(new URL("../vercel-app/workout.html",import.meta.url),"utf8");
  const elements = Object.fromEntries([...html.matchAll(/\bid="([^"]+)"/g)].map(([,id])=>[id,new Element()]));
  const docEvents = {}, winEvents = {};
  const document = {
    hidden:false,
    getElementById:id=>elements[id],
    createElement:()=>new Element(),
    addEventListener:(type,fn)=>{docEvents[type]=fn;}
  };
  const location = {search,pathname:"/workout.html"};
  const window = {localStorage:storage,addEventListener:(type,fn)=>{winEvents[type]=fn;}};
  let interval;
  const context = {
    ...hebrew,...core,LIBRARY,document,window,location,navigator:{locks:{request:(_key,fn)=>Promise.resolve().then(fn)}},
    history:{replaceState:(_a,_b,url)=>{location.search=url.slice(url.indexOf("?"));}},
    URLSearchParams,Date,console,
    renderWorkoutMedia:()=>{},
    setInterval:fn=>{interval=fn;}
  };
  const source = readFileSync(new URL("../vercel-app/workout-ui.js",import.meta.url),"utf8").replace(/^import .*;\r?\n/gm,"");
  vm.runInNewContext(source,context,{filename:"workout-ui.js"});
  return {
    elements,location,window,
    pageShow:()=>winEvents.pageshow(),
    visible:()=>docEvents.visibilitychange(),
    tick:()=>interval(),
    storageEvent:key=>winEvents.storage({key}),
    click:id=>elements[id].fire("click"),
    async set(index,done) { const input=elements["set-list"].children[index].children[0].children[0]; input.checked=done; await input.fire("change"); },
    async setValue(index,value) { const input=elements["set-list"].children[index].children[1].children[1]; input.value=value===null?"":String(value); await input.fire("change"); }
  };
}

test("screen starts, completes and undoes sets, navigates, reloads, leaves and resumes, then saves a partial summary once", async () => {
  const storage = new Storage();
  let ui=screen(storage,"?start=1&goal=handstand&level=beginner&day=B");
  ui.pageShow();
  assert.equal(ui.elements.ready.hidden,false);
  await ui.click("begin");
  assert.equal(ui.elements["active-workout"].hidden,false);
  assert.equal(core.readWorkout(storage).day,"B");
  await ui.set(0,true);
  await ui.set(0,false);
  assert.equal(core.workoutSummary(core.readWorkout(storage)).completedSets,0);
  await ui.set(0,true);
  await ui.click("start-rest");
  assert.equal(ui.elements["pause-rest"].hidden,false);
  await ui.click("pause-rest");
  assert.equal(core.readWorkout(storage).restPausedRemaining > 0,true);
  assert.equal(ui.elements["start-rest"].textContent,"המשך מנוחה");
  assert.equal(ui.elements["skip-rest"].hidden,false);
  ui=screen(storage);
  assert.equal(ui.elements["start-rest"].textContent,"המשך מנוחה");
  await ui.click("start-rest");
  assert.equal(core.readWorkout(storage).restPausedRemaining,null);
  assert.equal(ui.elements["pause-rest"].hidden,false);
  await ui.click("next");
  assert.equal(core.readWorkout(storage).currentExercise,1);
  ui=screen(storage);
  assert.equal(ui.elements["set-list"].children[0].children[0].children[0].checked,false);
  assert.equal(core.readWorkout(storage).exercises[0].completed[0],true);
  assert.ok(core.remainingRest(core.readWorkout(storage))>0);
  await ui.click("previous");
  assert.equal(ui.elements["set-list"].children[0].children[0].children[0].checked,true);
  assert.match(ui.elements["exercise-details"].href,/exercise=shoulder/);
  ui=screen(storage);
  await ui.click("finish");
  assert.equal(ui.elements["finish-dialog"].open,true);
  await ui.click("continue-workout");
  assert.equal(ui.elements["finish-dialog"].open,false);
  assert.equal(core.readWorkout(storage).finishedAt,null);
  await ui.click("finish");
  await ui.click("confirm-finish");
  assert.equal(ui.elements.summary.hidden,false);
  assert.equal(core.readTraining(storage).sessions.length,1);
  assert.match(ui.elements["history-status"].textContent,/נשמר/);
  ui=screen(storage);
  ui.pageShow();
  assert.equal(ui.elements.summary.hidden,false);
  assert.equal(core.readTraining(storage).sessions.length,1);
  ui=screen(storage,"?start=1&goal=general&level=beginner&day=C");
  ui.pageShow();
  assert.equal(ui.elements.ready.hidden,false);
  await ui.click("begin");
  assert.equal(core.readWorkout(storage).goal,"general");
  assert.equal(core.readWorkout(storage).day,"C");
  assert.equal(core.readTraining(storage).sessions.length,1);
});

test("screen captures, persists, summarizes, and displays reps and hold durations", async () => {
  const storage = new Storage();
  let ui = screen(storage,"?exercise=wall");
  await ui.click("begin");
  let field = ui.elements["set-list"].children[0].children[1].children[1];
  assert.equal(field.type,"number");
  assert.equal(field.min,"1");
  assert.equal(field.max,"1000");
  assert.match(field.attributes["aria-label"],/שניות/);
  await ui.setValue(0,18);
  await ui.set(0,true);
  field = ui.elements["set-list"].children[0].children[1].children[1];
  assert.equal(field.value,"18");
  await ui.setValue(0,1001);
  assert.equal(ui.elements["set-list"].children[0].children[1].children[1].value,"18");
  assert.match(ui.elements["storage-status"].textContent,/מספר שלם/);
  ui = screen(storage);
  assert.equal(ui.elements["set-list"].children[0].children[1].children[1].value,"18");
  await ui.click("finish");
  await ui.click("confirm-finish");
  assert.match(ui.elements["summary-exercises"].children[0].children[2].textContent,/18 שניות/);
  const training = trainingScreen(storage);
  const historyCard = training.elements.history.children[0];
  assert.equal(historyCard.children[3].children[0].textContent,"תוצאות לפי סט");
  assert.match(historyCard.children[3].children[1].textContent,/סט 1: 18 שניות/);
  const reps = screen(new Storage(),"?exercise=push");
  await reps.click("begin");
  assert.match(reps.elements["set-list"].children[0].children[1].children[1].attributes["aria-label"],/חזרות/);
  const unilateral = screen(new Storage(),"?exercise=lunge");
  await unilateral.click("begin");
  assert.match(unilateral.elements["set-list"].children[0].children[1].children[1].attributes["aria-label"],/חזרות לכל רגל/);
  const staticSide = screen(new Storage(),"?exercise=sidePlank");
  await staticSide.click("begin");
  assert.match(staticSide.elements["set-list"].children[0].children[1].children[1].attributes["aria-label"],/שניות לכל צד/);
});

test("screen starts an ordered custom workout from repeated exercise links", async () => {
  const storage = new Storage();
  const ui = screen(storage,"?start=1&goal=handstand&level=beginner&day=A&exercise=wrist&exercise=wall&exercise=push&name=Shoulder+day");
  assert.equal(ui.elements["single-exercise-choice"].hidden,true);
  assert.equal(ui.elements["ready-title"].textContent,"Shoulder day");
  await ui.click("begin");
  const saved = core.readWorkout(storage);
  assert.equal(saved.name,"Shoulder day");
  assert.deepEqual(saved.exercises.map(ex=>ex.id),["wrist","wall","push"]);
});

test("screen restores the visible set after failed writes and retries history saving after quota recovery", async () => {
  const storage = new Storage();
  const ui=screen(storage);
  await ui.click("begin");
  storage.failKey=core.ACTIVE_KEY;
  await ui.set(0,true);
  assert.equal(ui.elements["set-list"].children[0].children[0].children[0].checked,false);
  assert.equal(core.workoutSummary(core.readWorkout(storage)).completedSets,0);
  assert.match(ui.elements["storage-status"].textContent,/לא נשמר/);
  storage.failKey=null;
  await ui.set(0,true);
  storage.failKey=core.TRAINING_KEY;
  await ui.click("finish"); await ui.click("confirm-finish");
  assert.equal(ui.elements.summary.hidden,false);
  assert.equal(ui.elements["retry-save"].hidden,false);
  assert.ok(core.readWorkout(storage).finishedAt);
  storage.failKey=null;
  await ui.click("retry-save");
  assert.equal(ui.elements["retry-save"].hidden,true);
  assert.equal(core.readTraining(storage).sessions.length,1);
});

test("an existing active session wins over another requested plan and stale tabs cannot overwrite newer progress", async () => {
  const storage=new Storage();
  const first=screen(storage,"?goal=handstand&level=advanced&day=C");
  await first.click("begin");
  const second=screen(storage,"?start=1&goal=general&day=A");
  assert.equal(second.elements["active-workout"].hidden,false);
  await first.set(0,true);
  await second.click("next"); // stale snapshot: reload instead of overwriting.
  assert.equal(core.readWorkout(storage).currentExercise,0);
  assert.equal(core.workoutSummary(core.readWorkout(storage)).completedSets,1);
  await second.click("next");
  assert.equal(core.readWorkout(storage).currentExercise,1);
  first.storageEvent(core.ACTIVE_KEY);
  assert.equal(first.elements["exercise-name"].textContent,LIBRARY.dip.name);
});

test("expired rest restores as finished and corrupt storage presents an error without replacing it", async () => {
  const storage=new Storage();
  let workout=core.changeWorkout(fresh(),{type:"rest"},Date.now()-100000);
  core.saveWorkout(storage,workout);
  const ui=screen(storage);
  assert.equal(ui.elements["rest-time"].textContent,"00:00");
  assert.match(ui.elements["rest-announcement"].textContent,/הסתיימה/);
  storage.setItem(core.ACTIVE_KEY,"broken JSON");
  const broken=screen(storage);
  assert.equal(broken.elements.ready.hidden,true);
  assert.match(broken.elements["storage-status"].textContent,/לא ניתן לקרוא/);
  assert.equal(storage.getItem(core.ACTIVE_KEY),"broken JSON");
});

test("a full workout completes every set and finish freezes the saved duration and totals", () => {
  let workout=fresh({goal:"strength",level:"advanced",day:"B"});
  for (let index=0;index<workout.exercises.length;index++) {
    workout=core.changeWorkout(workout,{type:"exercise",index},now);
    for (let set=0;set<workout.exercises[index].sets;set++) workout=core.changeWorkout(workout,{type:"set",index:set,done:true},now);
  }
  workout=finish(workout);
  const summary=core.workoutSummary(workout,now+1000000);
  assert.equal(summary.completedSets,summary.totalSets);
  assert.equal(summary.completedExercises,summary.totalExercises);
  assert.equal(summary.seconds,91);
});

test("workout and training pages reference existing local resources and real fragment targets", () => {
  const root=new URL("../vercel-app/",import.meta.url);
  for (const file of ["index.html","training.html","workout.html"]) {
    const source=readFileSync(new URL(file,root),"utf8");
    for (const [,attr] of source.matchAll(/(?:href|src)="([^"]+)"/g)) {
      if (/^(https?:|data:)/.test(attr)) continue;
      const url=new URL(attr,new URL(file,root));
      if (url.pathname.endsWith("/")) url.pathname+="index.html";
      assert.ok(existsSync(url),file+" → "+attr);
      if (url.hash && url.pathname.endsWith(".html")) {
        const target=readFileSync(url,"utf8");
        const route = ["#home","#analyze"].includes(url.hash) && target.includes('id="homeView"') && target.includes('id="analyzerView"') && target.includes('"hashchange"');
        assert.ok(route || target.includes('id="'+url.hash.slice(1)+'"'),file+" fragment "+attr);
      }
    }
  }
  const coachPage=readFileSync(new URL("../preview/index.html",import.meta.url),"utf8");
  assert.match(coachPage,/src="\.\/assets\/capture-guide\.svg"/);
  assert.ok(existsSync(new URL("../preview/assets/capture-guide.svg",import.meta.url)));
  assert.ok(existsSync(new URL("../vercel-app/assets/illustrations/training-log-empty.svg",import.meta.url)));
});

test("native preparation runs when athlete web sources change", () => {
  const workflow=readFileSync(new URL("../.github/workflows/native-preparation.yml",import.meta.url),"utf8");
  const triggers=workflow.slice(0,workflow.indexOf("\njobs:"));
  assert.match(triggers,/pull_request:[\s\S]*paths:[\s\S]*'vercel-app\/\*\*'/);
});

function trainingScreen(storage,search="") {
  const html=readFileSync(new URL("../vercel-app/training.html",import.meta.url),"utf8");
  const elements=Object.fromEntries([...html.matchAll(/\bid="([^"]+)"/g)].map(([,id])=>[id,new Element()]));
  const winEvents={};
  const document={
    readyState:"complete",
    getElementById:id=>elements[id],
    createElement:()=>new Element(),
    createElementNS:()=>new Element()
  };
  const source=readFileSync(new URL("../vercel-app/training-ui.js",import.meta.url),"utf8").replace(/^import .*;\r?\n/gm,"");
  const location={search,hash:""};
  const window={location,addEventListener:(type,fn)=>{winEvents[type]=fn;}};
  const context={
    ...hebrew,...core,GOALS,LEVELS,LIBRARY,generatePlan,CATEGORIES,EXERCISES,FILTER_LEVELS,normalizeSearch,searchExercises,progressionFor,FITNESS_ART,fitnessFigure:(s,n,c)=>fitnessFigure(s,n,c,document),
    exerciseSteps,planGuides,anatomySlugs,illustrationSlugs,schematicExerciseIds,createSchematic,
    document,localStorage:storage,location,
    navigator:{locks:{request:(_key,fn)=>Promise.resolve().then(fn)}},
    window,
    Intl,URLSearchParams,crypto:globalThis.crypto
  };
  vm.runInNewContext(source,context,{filename:"training-ui.js"});
  return {elements,location,window,refresh:()=>winEvents.pageshow(),storageEvent:key=>winEvents.storage({key})};
}

test("training screen builds an ordered custom workout and gates it while another session is active", async () => {
  const storage=new Storage();
  const ui=trainingScreen(storage);
  const rows=ui.elements["custom-exercises"].children;
  for (const id of ["wall","wrist","push"]) {
    const row=rows.find(item=>item.children[0].id==="custom-exercise-"+id);
    row.children[0].checked=true;
    await row.children[0].fire("change");
  }
  assert.match(ui.elements["custom-selection-count"].textContent,/עמידת ידיים עם הפנים לקיר ← חימום כפות ידיים ← שכיבות סמיכה/);
  const order=ui.elements["custom-workout-order"];
  assert.deepEqual(order.children.map(row=>row.children[0].textContent),[LIBRARY.wall.name,LIBRARY.wrist.name,LIBRARY.push.name]);
  assert.equal(order.children[0].children[1].children[0].disabled,true);
  assert.equal(order.children[2].children[1].children[1].disabled,true);
  await order.children[0].children[1].children[1].fire("click");
  assert.deepEqual(ui.elements["custom-workout-order"].children.map(row=>row.children[0].textContent),[LIBRARY.wrist.name,LIBRARY.wall.name,LIBRARY.push.name]);
  ui.elements["custom-workout-name"].value="Shoulder day";
  await ui.elements["start-custom-workout"].fire("click");
  const params=new URLSearchParams(ui.window.location.href.split("?")[1]);
  assert.deepEqual(params.getAll("exercise"),["wrist","wall","push"]);
  assert.equal(params.get("name"),"Shoulder day");

  core.saveWorkout(storage,marked(fresh()));
  const resumed=trainingScreen(storage);
  assert.equal(resumed.elements["start-custom-workout"].disabled,true);
  assert.match(resumed.elements["custom-workout-status"].textContent,/יש אימון פעיל/);
});

test("custom workout search filters choices without losing selected exercises or their order", async () => {
  const ui=trainingScreen(new Storage());
  const choose=id=>ui.elements["custom-exercises"].children.find(row=>row.children[0].id==="custom-exercise-"+id).children[0];
  choose("wall").checked=true;
  await choose("wall").fire("change");
  const search=ui.elements["custom-exercise-search"];
  search.value="front lever";
  await search.fire("input");
  assert.ok(ui.elements["custom-exercises"].children.some(row=>row.children[0]?.id==="custom-exercise-frontLeverTuck"));
  assert.ok(!ui.elements["custom-exercises"].children.some(row=>row.children[0]?.id==="custom-exercise-wall"));
  assert.deepEqual(ui.elements["custom-workout-order"].children.map(row=>row.children[0].textContent),[LIBRARY.wall.name]);
  search.value="no such movement";
  await search.fire("input");
  assert.match(ui.elements["custom-exercises"].children[0].textContent,/לא נמצאו תרגילים מתאימים/);
  search.value="";
  await search.fire("input");
  assert.equal(choose("wall").checked,true);
});

test("weekly training activity groups saved sessions by local calendar day", () => {
  const storage=new Storage();
  const atOffset=days=>{const date=new Date();date.setHours(12,0,0,0);date.setDate(date.getDate()-days);return date.toISOString();};
  storage.setItem(core.TRAINING_KEY,JSON.stringify({sessions:[
    {id:"today-a",date:atOffset(0),name:"Today A",exercises:["wall"]},
    {id:"today-b",date:atOffset(0),name:"Today B",exercises:["push"]},
    {id:"yesterday",date:atOffset(1),name:"Yesterday",exercises:["wrist"]},
    {id:"older",date:atOffset(8),name:"Older",exercises:["squat"]}
  ]}));
  const ui=trainingScreen(storage);
  const chart=ui.elements["weekly-activity"];
  assert.equal(chart.children.length,7);
  assert.equal(chart.children[0].attributes.role,"listitem");
  assert.equal(chart.children.reduce((sum,day)=>sum+Number(day.children[2].textContent),0),3);
  assert.equal(chart.children.at(-1).children[2].textContent,"2");
  assert.match(chart.children.at(-1).attributes["aria-label"],/2 אימונים נשמרו/);
  assert.equal(ui.elements.stats.children[1].children[0].textContent,"3");
  assert.match(ui.elements["weekly-activity-summary"].textContent,/3 אימונים נשמרו בשבוע הזה/);
});

test("empty training history uses a local decorative illustration with real empty-state copy", () => {
  const ui=trainingScreen(new Storage());
  const state=ui.elements.history.children[0];
  assert.equal(state.className,"history-empty-state");
  assert.match(state.children[0].src,/assets\/illustrations\/training-log-empty\.svg$/);
  assert.equal(state.children[0].alt,"");
  assert.match(state.children[1].textContent,/כשתשמרו אימון/);
});

test("exercise progress shows the newest measured workout and best completed-set value", () => {
  const storage=new Storage();
  const record=(id,value,at,key)=>{
    let workout=core.createWorkout({exerciseId:id},at,key);
    workout=core.changeWorkout(workout,{type:"set-value",index:0,value},at+1000);
    workout=core.changeWorkout(workout,{type:"set",index:0,done:true},at+2000);
    workout=core.changeWorkout(workout,{type:"finish"},at+92000);
    core.saveFinishedWorkout(storage,workout);
  };
  record("wall",18,now-172800000,"older-measure");
  record("wall",15,now-86400000,"newer-measure");
  const ui=trainingScreen(storage);
  const cards=ui.elements["exercise-progress"].children;
  assert.equal(cards.length,1);
  assert.equal(cards[0].children[0].textContent,LIBRARY.wall.name);
  assert.match(cards[0].children[1].textContent,/באימון האחרון עם מדידה: 15 שניות · הערך הגבוה ביותר: 18 שניות/);
  assert.match(cards[0].children[2].textContent,/2 אימונים עם מדידה/);
});

test("exercise progress omits unmeasured and incomplete sets", () => {
  const storage=new Storage();
  storage.setItem(core.TRAINING_KEY,JSON.stringify({sessions:[{
    id:"incomplete-measure",date:new Date(now).toISOString(),name:"Unfinished attempt",exercises:["wall"],
    setResults:[{id:"wall",completedSets:0,plannedSets:3,unit:"sec",values:[30,null,null]}]
  }]}));
  const ui=trainingScreen(storage);
  assert.equal(ui.elements["exercise-progress"].children.length,1);
  assert.match(ui.elements["exercise-progress"].children[0].textContent,/כשתזינו חזרות או שניות/);
});

test("training screen resumes active work, displays completed history, and preserves it when changing plans or logging legacy work", async () => {
  const storage=new Storage();
  const ui=trainingScreen(storage);
  const workout=marked(fresh());
  core.saveWorkout(storage,workout);
  ui.refresh();
  assert.equal(ui.elements["start-workout"].href,"./workout.html");
  assert.match(ui.elements["start-workout"].textContent,/המשך/);
  const finished=finish(workout);
  core.saveWorkout(storage,finished);
  core.saveFinishedWorkout(storage,finished);
  ui.refresh();
  assert.match(ui.elements["start-workout"].href,/start=1/);
  assert.equal(ui.elements.history.children.length,1);
  assert.match(ui.elements.history.children[0].children[2].textContent,/1 סטים/);
  ui.elements.goal.value="general";
  await ui.elements.goal.fire("change");
  assert.equal(core.readTraining(storage).sessions.length,1);
  assert.equal(core.readTraining(storage).goal,"general");
  const checkbox=ui.elements.exercises.children[0].children[0];
  checkbox.checked=true;
  await ui.elements.save.fire("click");
  assert.equal(core.readTraining(storage).sessions.length,2);
  assert.equal(core.readTraining(storage).sessions[0].id,finished.id);
});

test("training preferences changed in another tab are not reverted when this tab logs a session", async () => {
  const storage=new Storage();
  const older=trainingScreen(storage);
  const newer=trainingScreen(storage);
  newer.elements.goal.value="strength";
  await newer.elements.goal.fire("change");
  newer.elements.level.value="advanced";
  await newer.elements.level.fire("change");
  await newer.elements["day-tabs"].children[2].fire("click");
  assert.deepEqual(
    [core.readTraining(storage).goal,core.readTraining(storage).level,core.readTraining(storage).day],
    ["strength","advanced","C"]
  );

  older.storageEvent(core.TRAINING_KEY);
  assert.deepEqual([older.elements.goal.value,older.elements.level.value],["strength","advanced"]);
  assert.equal(older.elements["day-tabs"].children[2].attributes["aria-pressed"],"true");
  assert.match(older.elements["start-workout"].href,/goal=strength/);
  assert.match(older.elements["start-workout"].href,/level=advanced/);
  assert.match(older.elements["start-workout"].href,/day=C/);
  older.elements.exercises.children[0].children[0].checked=true;
  await older.elements.save.fire("click");

  const saved=core.readTraining(storage);
  assert.deepEqual([saved.goal,saved.level,saved.day],["strength","advanced","C"]);
  assert.deepEqual([saved.sessions[0].goal,saved.sessions[0].level], ["strength","advanced"]);
  assert.equal(saved.sessions[0].name,generatePlan("strength","advanced").find(item=>item.id==="C").name);
});

test("a double-click on manual workout logging saves one record and keeps the success message", async () => {
  const storage=new Storage();
  const ui=trainingScreen(storage);
  ui.elements.exercises.children[0].children[0].checked=true;
  await Promise.all([ui.elements.save.fire("click"),ui.elements.save.fire("click")]);
  assert.equal(core.readTraining(storage).sessions.length,1);
  assert.match(ui.elements["save-status"].textContent,/נשמר/);
  assert.equal(ui.elements.save.disabled,false);
});

test("manual workout logging keeps the selection and retries after a storage quota failure", async () => {
  const storage=new Storage();
  const ui=trainingScreen(storage);
  const checkbox=ui.elements.exercises.children[0].children[0];
  checkbox.checked=true;
  storage.failKey=core.TRAINING_KEY;
  await ui.elements.save.fire("click");
  assert.equal(ui.elements.save.disabled,false);
  assert.equal(checkbox.checked,true);
  assert.equal(core.readTraining(storage).sessions.length,0);
  assert.match(ui.elements["save-status"].textContent,/לא הצלחנו לשמור/);

  storage.failKey=null;
  await ui.elements.save.fire("click");
  assert.equal(core.readTraining(storage).sessions.length,1);
  assert.equal(checkbox.checked,false);
  assert.match(ui.elements["save-status"].textContent,/נשמר/);
});

test("exercise details navigate a safe skill progression and provide a return to the saved workout", async () => {
  const ui=trainingScreen(new Storage(),"?exercise=wall");
  assert.equal(ui.elements["exercise-dialog"].open,true);
  assert.equal(ui.elements["exercise-detail-title"].textContent,LIBRARY.wall.name);
  const media=ui.elements["exercise-detail-content"].children.find(child=>child.className==="exercise-schematic");
  assert.ok(media);
  assert.match(media.children[0].attributes["aria-label"],/schematic/i);
  assert.match(media.children[1].textContent,/לא צילום ולא בדיקת טכניקה/);
  assert.equal(ui.elements["detail-return-workout"].hidden,false);
  const path=ui.elements["exercise-detail-content"].children.find(child=>child.className==="progression-path");
  assert.ok(path);
  assert.match(path.children[1].textContent,/שלב 2 מתוך/);
  const next=path.children[2].children.find(button=>button.textContent.startsWith("השלב הבא"));
  assert.ok(next);
  await next.fire("click");
  assert.equal(ui.elements["exercise-detail-title"].textContent,"ניתוק אצבעות מקיר עם הפנים לקיר");
  assert.equal(ui.elements["detail-return-workout"].hidden,false);
});

test("every schematic renders accessible SVG, and matched images retain attribution without reloading for each set", () => {
  const previous=globalThis.document;
  globalThis.document={createElement:()=>new Element(),createElementNS:()=>new Element()};
  try {
    for (const [id,media] of Object.entries(WORKOUT_MEDIA)) {
      if (!media.pose) continue;
      const svg=createSchematic(id);
      assert.equal(svg.attributes.role,"img");
      assert.ok(svg.attributes["aria-label"].includes(legacyText(LIBRARY[id].name)));
      assert.ok(svg.children.length>=3);
    }
    for(const [name,id] of Object.entries(schematicExerciseIds)){
      const svg=createSchematic(id,name,globalThis.document);
      assert.equal(svg.attributes.role,"img",name);
      assert.match(svg.attributes["aria-label"],/schematic/i,name);
      assert.ok(svg.children.length>=3,name);
    }
    const holder=new Element();
    renderWorkoutMedia(holder,"inclinePush");
    const figure=holder.children[0];
    assert.match(figure.children[0].src,/incline-push-up\/frame-1.svg$/);
    assert.match(figure.children[1].children[0].href,/ATTRIBUTION.md$/);
    renderWorkoutMedia(holder,"inclinePush");
    assert.equal(holder.children[0],figure);
    renderWorkoutMedia(holder,"wrist");
    assert.equal(holder.children[0].children[0].attributes.role,"img");
    renderWorkoutMedia(holder,"plancheFull");
    assert.match(holder.children[0].children[0].textContent,/no verified illustration/i);
  } finally { globalThis.document=previous; }
});

test("fitness pilot uses exact movement matches, separate card assets, and one frame for static holds", () => {
  const doc={createElement:()=>new Element()};
  assert.equal(FITNESS_ART["L-sit עם ברכיים כפופות"],undefined);
  assert.equal(FITNESS_ART["עמידת ידיים עם הפנים לקיר"],undefined);
  assert.equal(Object.keys(FITNESS_ART).length,6);
  for(const [name,slug] of Object.entries(FITNESS_ART)){
    const card=fitnessFigure(slug,name,"card",doc);
    const cardImage=card.children[0].children[0].children[0];
    assert.equal(cardImage.width/cardImage.height,4/3);
    assert.ok(existsSync(new URL("../vercel-app/assets/fitness/"+slug+"-card.jpg",import.meta.url)));
    const detail=fitnessFigure(slug,name,"detail",doc);
    assert.equal(detail.children[0].children.length,["l-sit","hollow"].includes(slug)?1:2);
    for(const panel of detail.children[0].children){
      assert.equal(panel.children[0].width/panel.children[0].height,4/3);
      assert.ok(existsSync(new URL("../vercel-app/"+panel.children[0].src.slice(2),import.meta.url)));
    }
  }
});

test('Planche Lean can be chosen for a workout, reloaded and completed with independent history',()=>{
 const workout=core.createWorkout({exerciseId:'plancheLean'},Date.now(),'lean-session');
 assert.equal(workout.exercises.length,1);assert.equal(workout.exercises[0].id,'plancheLean');
 assert.ok(core.validateWorkout(workout));
 const values=new Map();const storage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v)};
 core.saveWorkout(storage,workout);
 const done=core.changeWorkout(core.changeWorkout(core.readWorkout(storage),{type:'set',index:0,done:true}),{type:'finish'});
 core.saveFinishedWorkout(storage,done);core.saveFinishedWorkout(storage,done);
 assert.equal(core.readTraining(storage).sessions.length,1);
 assert.deepEqual(core.readTraining(storage).sessions[0].exercises,['plancheLean']);
 assert.deepEqual(core.createWorkout({exerciseId:'unknown'},Date.now(),'fallback').exercises.map(x=>x.id),core.createWorkout({},Date.now(),'standard').exercises.map(x=>x.id));
});
