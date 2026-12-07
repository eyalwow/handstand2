// Last onboarding step: the athlete picks a focus and level, and the training plan follows them.
import { GOALS, LEVELS, generatePlan } from "./training-core.js";
import { TRAINING_KEY, readTraining } from "./workout-core.js";
import { node } from "./hub-ui.js";

const step = document.getElementById("onboardingFinish");
const next = document.getElementById("onboardingNext");
if (step && next) {
  const choice = { goal: "handstand", level: "beginner", touched: false };
  const box = node("div", undefined, "plan-setup");
  const preview = node("p", undefined, "plan-preview");
  preview.setAttribute("role", "status");

  const update = () => {
    const plan = generatePlan(choice.goal, choice.level);
    preview.textContent = "התוכנית: " + plan.map(day => day.name).join(" · ");
  };
  const group = (title, name, items) => {
    const set = node("fieldset");
    set.append(node("legend", title));
    const row = node("div", undefined, "choice-row");
    for (const item of items) {
      const label = node("label");
      const input = document.createElement("input");
      input.type = "radio";
      input.name = name;
      input.value = item.id;
      input.checked = choice[name === "plan-goal" ? "goal" : "level"] === item.id;
      input.addEventListener("change", () => {
        choice[name === "plan-goal" ? "goal" : "level"] = item.id;
        choice.touched = true;
        update();
      });
      label.append(input, node("span", item.label));
      row.append(label);
    }
    set.append(row);
    return set;
  };
  try {
    const saved = readTraining(localStorage);
    if (GOALS.some(item => item.id === saved.goal)) choice.goal = saved.goal;
    if (LEVELS.some(item => item.id === saved.level)) choice.level = saved.level;
  } catch { /* keep defaults; nothing is overwritten below */ }
  box.append(group("על מה בונים את התוכנית?", "plan-goal", GOALS), group("מה הרמה כרגע?", "plan-level", LEVELS), preview);
  step.querySelector(".onboard-body").append(box);
  update();

  // Capture phase: runs while the final step is still visible, before onboarding closes it.
  next.addEventListener("click", () => {
    if (step.hidden || !choice.touched) return;
    try {
      const data = readTraining(localStorage);
      localStorage.setItem(TRAINING_KEY, JSON.stringify({ ...data, goal: choice.goal, level: choice.level }));
      window.dispatchEvent(new Event("storage"));
    } catch {
      preview.textContent = "לא הצלחנו לשמור את התוכנית במכשיר. אפשר לבחור אותה במסך האימונים.";
    }
  }, { capture: true });
}
