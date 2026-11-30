import test from "node:test";
import assert from "node:assert/strict";
import {EXERCISES,CATEGORIES,FILTER_LEVELS,searchExercises} from "../vercel-app/exercise-library.js";
import {exerciseSteps} from "../vercel-app/exercise-steps.js";
import {EXERCISE_PATHS,progressionFor} from "../vercel-app/exercise-progressions.js";
import {LIBRARY} from "../vercel-app/training-core.js";
import {anatomySlugs,illustrationSlugs,schematicExerciseIds} from "../vercel-app/exercise-media.js";
import {FITNESS_ART} from "../vercel-app/fitness-art.js";
import {SCHEMATIC_POSE_IDS} from "../vercel-app/workout-media.js";
import {existsSync} from "node:fs";
import {fileURLToPath} from "node:url";

test("library provides over 100 distinct named exercises with practical descriptions", () => {
  assert.ok(EXERCISES.length >= 101);
  assert.equal(new Set(EXERCISES.map(ex => ex.name)).size, EXERCISES.length);
  assert.ok(CATEGORIES.length >= 8);
  for (const ex of EXERCISES) {
    assert.ok(CATEGORIES.includes(ex.category));
    assert.ok(FILTER_LEVELS.includes(ex.level));
    assert.ok(ex.name.length >= 4);
    assert.ok(ex.equipment.length >= 3);
    assert.ok(ex.tip.length >= 12);
  }
});
test("search and combined filters return only matching exercises", () => {
  const bands=searchExercises({query:"  גומייה "});
  assert.ok(bands.length>=3);
  assert.ok(bands.every(ex => [ex.name,ex.category,ex.equipment].some(s=>s.includes("גומייה"))));
  const matches=searchExercises({category:"רגליים",level:"מתחיל"});
  assert.ok(matches.length>0);
  assert.ok(matches.every(ex=>ex.category==="רגליים" && ex.level==="מתחיל"));
  assert.equal(searchExercises({query:"תרגיל שאינו קיים"}).length,0);
});
test("empty filters return the full library without mutating the source", () => {
  assert.equal(searchExercises().length,EXERCISES.length);
  assert.notEqual(searchExercises(),EXERCISES);
});


test("illustrations use existing verified files and match catalogue names", () => {
  assert.ok(Object.keys(illustrationSlugs).length>=20);
  for (const [name,slug] of Object.entries(illustrationSlugs)) {
    assert.ok(EXERCISES.some(ex => ex.name===name),name);
    for (const frame of [1,2,3]) assert.ok(existsSync(fileURLToPath(new URL("../vercel-app/assets/exercises/"+slug+"/frame-"+frame+".svg",import.meta.url))),slug+" frame "+frame);
    assert.notEqual(slug,"squat"); // This source illustration includes a barbell.
    assert.notEqual(slug,"reverse-lunge"); // This source illustration includes dumbbells.
  }
});

test("exercise media maps exact catalogue names to local art or labelled schematic poses", () => {
  const mapped=new Set([...Object.keys(FITNESS_ART),...Object.keys(illustrationSlugs),...Object.keys(anatomySlugs),...Object.keys(schematicExerciseIds)]);
  const catalogueNames=new Set(EXERCISES.map(ex=>ex.name));
  const matched=[...mapped].filter(name=>catalogueNames.has(name));
  assert.equal(matched.length,58,"the first wave should cover 42 matching stills and 16 labelled schematics");
  assert.equal([...new Set([...Object.keys(FITNESS_ART),...Object.keys(illustrationSlugs),...Object.keys(anatomySlugs)])].filter(name=>catalogueNames.has(name)).length,42);
  assert.equal(Object.keys(schematicExerciseIds).length,16);
  for(const [name,slug] of Object.entries(anatomySlugs)){
    assert.ok(catalogueNames.has(name),name);
    assert.ok(existsSync(fileURLToPath(new URL("../vercel-app/assets/anatomy/"+slug+".webp",import.meta.url))),slug);
  }
  const poseIds=new Set(SCHEMATIC_POSE_IDS);
  for(const [name,id] of Object.entries(schematicExerciseIds)){
    assert.ok(catalogueNames.has(name),name);
    assert.ok(poseIds.has(id),name+" → "+id);
  }
});

test("skill paths are navigable and every catalog movement has an exact step-by-step description", () => {
  for(const exercise of EXERCISES)assert.ok(exerciseSteps[exercise.name],"Missing steps: "+exercise.name);
  for(const path of EXERCISE_PATHS){
    assert.ok(path.steps.length>=4,path.name);
    assert.equal(new Set(path.steps).size,path.steps.length,path.name);
    for(const name of path.steps){
      assert.ok(EXERCISES.some(ex=>ex.name===name),path.name+" → "+name);
      assert.ok(Object.values(LIBRARY).some(ex=>ex.name===name),"Not available in workout builder: "+name);
    }
    for(const name of path.steps){
      const found=progressionFor(name);
      assert.equal(found.name,path.name);
      assert.ok(found.index>=0&&found.index<path.steps.length);
    }
  }
  assert.equal(progressionFor("החזקת טאק פתוח בפלאנץ׳").index,3);
  assert.equal(progressionFor("החזקת רגל אחת פרונט לבר").index,3);
});
