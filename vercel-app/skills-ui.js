import { SKILL_PATHS, readSkillMarks, setSkillMark, pathState } from "./skills-core.js";
import { readTraining, exerciseRecords } from "./workout-core.js";
import { node, lineProgress } from "./hub-ui.js";

const $ = id => document.getElementById(id);
const params = new URLSearchParams(location.search);
let selected = SKILL_PATHS.some(skill => skill.id === params.get("path")) ? params.get("path") : "handstand";

function read() {
  let records = [], marks = { version: 1, done: {} }, problem = "";
  try { records = exerciseRecords(readTraining(localStorage).sessions); }
  catch { problem = "לא ניתן לקרוא את היסטוריית האימונים. הנתונים לא שונו."; }
  try { marks = readSkillMarks(localStorage); }
  catch { problem = "לא ניתן לקרוא את הסימונים השמורים. הנתונים לא שונו."; }
  return { records, marks, problem };
}

const target = info => info.defaultTarget || (info.unit === "sec" ? "10–20 שניות" : "6–10 חזרות");

function render(focusId) {
  const { records, marks, problem } = read();
  $("skills-status").textContent = problem;
  const tabs = $("path-list");
  tabs.replaceChildren(...SKILL_PATHS.map(skill => {
    const state = pathState(skill, marks, records);
    const button = node("button", undefined, "path-chip");
    button.type = "button";
    button.id = "path-" + skill.id;
    button.setAttribute("aria-pressed", String(skill.id === selected));
    button.append(node("strong", skill.title), node("span", state.doneCount + " מתוך " + state.steps.length));
    button.addEventListener("click", () => {
      selected = skill.id;
      params.set("path", selected);
      history.replaceState(null, "", location.pathname + "?" + params);
      render(button.id);
    });
    return button;
  }));
  const state = pathState(SKILL_PATHS.find(skill => skill.id === selected), marks, records);
  $("path-title").textContent = state.title;
  $("path-goal").textContent = state.goal + " · " + state.doneCount + " מתוך " + state.steps.length + " שלבים סומנו";
  $("path-line").replaceChildren(lineProgress(state.doneCount, state.steps.length, state.doneCount + " מתוך " + state.steps.length + " שלבים"));
  const analysis = $("path-analysis");
  analysis.hidden = !state.analysis;
  if (state.analysis) {
    analysis.href = "./index.html?" + new URLSearchParams({ analyze: state.analysis }) + "#catalog";
    analysis.textContent = state.analysis === "handstand" ? "ניתוח וידאו לעמידת ידיים" : "מדידת וידאו ניסיונית ל" + state.title + ", ללא ציון";
  }
  $("step-list").replaceChildren(...state.steps.map((step, index) => {
    const phase = step.done ? "done" : index === state.current ? "now" : "later";
    const item = node("li", undefined, "skill-step " + phase);
    item.append(node("span", String(index + 1), "step-node"));
    const card = node("article");
    const heading = node("h3", step.info.name);
    card.append(heading);
    card.append(node("p", "יעד תרגול: " + target(step.info) + " · " + step.info.equipment, "muted"));
    if (step.record) card.append(node("p", "השיא שנרשם: " + step.record.best + " " + step.record.unit, "record"));
    if (phase === "now") card.append(node("p", step.info.tip, "tip"));
    const actions = node("div", undefined, "step-actions");
    const practise = node("a", "תרגול השלב", phase === "now" ? "primary" : "secondary");
    practise.href = "./workout.html?" + new URLSearchParams({ start: "1", exercise: step.id });
    const details = node("a", "הדרכה", "secondary");
    details.href = "./training.html?" + new URLSearchParams({ exercise: step.id });
    const mark = node("button", step.done ? "ביטול הסימון" : "סימון כשלב בשליטה", "text-button");
    mark.type = "button";
    mark.id = "mark-" + step.id;
    mark.setAttribute("aria-pressed", String(step.done));
    mark.addEventListener("click", () => {
      try { setSkillMark(localStorage, state.id, step.id, !step.done); render(mark.id); }
      catch { $("skills-status").textContent = "הסימון לא נשמר. בדקו שהאחסון בדפדפן זמין."; }
    });
    actions.append(practise, details, mark);
    card.append(actions);
    item.append(card);
    return item;
  }));
  if (focusId) $(focusId)?.focus({ preventScroll: true });
}

render();
// A path opened from a link must be visible in the scrolling picker.
$("path-" + selected)?.scrollIntoView({ block: "nearest", inline: "center" });
window.addEventListener("pageshow", () => render());
window.addEventListener("storage", () => render());
