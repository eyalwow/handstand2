import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { ANALYSIS_CATALOG } from "../vercel-app/analysis-catalog.js";
import { instructionsFor } from "../vercel-app/analysis-copy.js";
import { evidenceTextInLocale } from "../vercel-app/analysis-evidence-i18n.js";
import { EXERCISES, searchExercises } from "../vercel-app/exercise-library.js";
import { exerciseName, filmingGuide } from "../vercel-app/exercise-i18n.js";
import { exerciseSteps, planGuides } from "../vercel-app/exercise-steps.js";
import { buildIntelligentCoaching } from "../vercel-app/handstand-coaching.js";
import {
  DEFAULT_LOCALE, bindLanguageSetting, legacyText, locale,
  locales, localizePage, resolveLocale, translate,
} from "../vercel-app/i18n.js";
import { GOALS, LEVELS, LIBRARY, generatePlan } from "../vercel-app/training-core.js";

const app = new URL("../vercel-app/", import.meta.url);
const parameters = message => new Set(Array.from(message.matchAll(/\{(\w+)\}/g), match => match[1]));
const hebrew = /[\u0590-\u05ff]/u;

test("all shipped locale catalogs have the same nonempty messages and interpolation parameters", () => {
  const english = locales[DEFAULT_LOCALE].messages;
  for (const [language, { messages }] of Object.entries(locales)) {
    assert.deepEqual(Object.keys(messages).sort(), Object.keys(english).sort(), language);
    for (const [key, text] of Object.entries(messages)) {
      assert.ok(text.trim(), language + " " + key);
      assert.deepEqual(parameters(text), parameters(english[key]), language + " " + key);
      if (language === "en") assert.doesNotMatch(text, hebrew, key);
    }
  }
});

test("MOVALYT templates and renderers reference translated message keys", () => {
  for (const file of readdirSync(app)) {
    if (!/\.(html|js)$/.test(file) || file.startsWith("messages-")) continue;
    const source = readFileSync(new URL(file, app), "utf8");
    const keys = [
      ...Array.from(source.matchAll(/\bt\(["']([a-z0-9.-]+)["']/g), match => match[1]),
      ...Array.from(source.matchAll(/data-i18n="([^"]+)"/g), match => match[1]),
      ...Array.from(source.matchAll(/data-i18n-attrs="([^"]+)"/g))
        .flatMap(match => match[1].split(" ").map(binding => binding.split(":")[1])),
    ];
    for (const key of keys) {
      assert.ok(Object.hasOwn(locales.en.messages, key), file + " " + key);
    }
    if (file.endsWith(".html")) {
      assert.match(source, /lang="en" dir="ltr"/);
      assert.match(source, /src="\.\/i18n-page\.js"/);
      assert.doesNotMatch(source, hebrew);
    }
  }
});

test("English is the default and an unsupported preference falls back to English", () => {
  assert.equal(locale, "en");
  for (const invalid of [null, "", "unknown", "toString", "__proto__"]) {
    assert.equal(resolveLocale(invalid), "en");
  }
  assert.equal(translate("xx", "settings.language"), "App language");
  assert.equal(translate("he", "settings.language"), "שפת האפליקציה");
});

test("the selected Hebrew locale is restored and page language, direction and attributes are applied", async () => {
  const previous = globalThis.localStorage;
  try {
    globalThis.localStorage = { getItem: key => key === "movalyt:locale" ? "he" : null };
    const restored = await import("../vercel-app/i18n.js?he-restored");
    const title = { dataset: { i18n: "settings.language" } };
    const button = {
      dataset: { i18nAttrs: "aria-label:settings.language" },
      setAttribute(name, value) { this[name] = value; },
    };
    const doc = {
      documentElement: {},
      querySelectorAll(selector) { return selector === "[data-i18n]" ? [title] : [button]; },
    };
    restored.localizePage(doc);
    assert.deepEqual(doc.documentElement, { lang: "he", dir: "rtl" });
    assert.equal(title.textContent, "שפת האפליקציה");
    assert.equal(button["aria-label"], title.textContent);
  } finally {
    if (previous === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = previous;
  }
});

test("exercise options, instruction steps, and every goal and level in the plan have English copy", () => {
  const check = (text) => {
    assert.equal(typeof text, "string");
    assert.ok(text.trim());
    assert.doesNotMatch(text, hebrew);
  };
  for (const exercise of ANALYSIS_CATALOG) {
    check(exerciseName(exercise));
    check(filmingGuide(exercise));
    for (const criterion of exercise.criteria) check(legacyText(criterion));
    for (const instruction of instructionsFor(exercise)) check(instruction);
    if (exercise.definition) check(legacyText(exercise.definition));
  }
  for (const exercise of [...EXERCISES, ...Object.values(LIBRARY)]) {
    for (const field of ["name", "equipment", "tip"]) check(legacyText(exercise[field]));
  }
  for (const step of Object.values(exerciseSteps)) check(legacyText(step));
  for (const [, cue, easier] of Object.values(planGuides)) {
    check(legacyText(cue));
    check(legacyText(easier));
  }
  for (const goal of GOALS) {
    for (const level of LEVELS) {
      for (const day of generatePlan(goal.id, level.id)) {
        for (const label of [day.name, day.focus, ...day.list.map(ex => ex.target)]) check(legacyText(label));
      }
    }
  }
  assert.ok(searchExercises({ query: "goblet squat", displayText: legacyText }).length > 0);
  assert.equal(exerciseName(ANALYSIS_CATALOG.find(x => x.id === "front-lever-advanced-tuck-band")),
    "Front Lever · Band-Assisted Advanced Tuck");
});

test("reports with existing Hebrew hold and motion evidence display in English", () => {
  const testHold = { seconds: 5.2, start: 2, end: 7.2, censored: true };
  const control = { start: 2, end: 7.2, pelvisRangePercent: 2.4, tiltRangeDegrees: 3.5 };
  const ending = {
    windowStart: 6, at: 7.2,
    metrics: {
      pelvisDriftPercent: 7.1, pelvisSpeedPercentPerSecond: 5,
      tiltChangeDegrees: 4, shoulderChangeDegrees: 10, bodyLineChangePercent: 4,
      legSeparationChange: 0.1, growingOscillation: true,
    },
  };
  const plan = buildIntelligentCoaching({ hold: testHold, control, ending }, null, null);
  const translated = plan.evidence.map(item => evidenceTextInLocale(item.text)).join(" ");
  assert.doesNotMatch(translated, hebrew);
  for (const value of ["5.2", "2.4", "3.5", "7.1", "10.0"]) assert.ok(translated.includes(value), value);
  assert.equal(evidenceTextInLocale("משוב אישי"), "משוב אישי");
});

test("changing the language writes only the locale preference before refreshing", () => {
  const previous = { localStorage: globalThis.localStorage, location: globalThis.location };
  const options = [], writes = [];
  let change, reloads = 0, fail = false;
  const select = { append(option) { options.push(option); }, addEventListener(_, listener) { change = listener; } };
  const status = {};
  try {
    globalThis.localStorage = { setItem(key, value) {
      if (fail) throw new Error("quota");
      writes.push([key, value]);
    } };
    globalThis.location = { reload() { reloads++; } };
    bindLanguageSetting({ querySelector: selector => selector === "#appLanguage" ? select : status, createElement: () => ({}) });
    assert.deepEqual(options.map(option => [option.value, option.dir]), [["en", "ltr"], ["he", "rtl"]]);
    assert.equal(select.value, "en");
    select.value = "he";
    fail = true;
    change();
    assert.equal(select.value, "en");
    assert.match(status.textContent, /Could not save/);
    assert.equal(reloads, 0);
    fail = false;
    select.value = "he";
    change();
    assert.deepEqual(writes, [["movalyt:locale", "he"]]);
    assert.equal(reloads, 1);
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete globalThis[key];
      else globalThis[key] = value;
    }
  }
});
