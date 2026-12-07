// Home additions: this week and the skill paths, read from saved records only.
import { SKILL_PATHS, readSkillMarks, pathState, weekDays } from "./skills-core.js";
import { readTraining } from "./workout-core.js";
import { node, lineProgress, weekStrip } from "./hub-ui.js";
import { readPlans, describeSlot, weekAdherence, startRoutine } from "./routines-core.js";

// A skill path can ask for its own analysis entry: open it through the catalog card the athlete would tap.
const params = new URLSearchParams(location.search);
const wanted = params.get("analyze");
if (wanted) {
  params.delete("analyze");
  history.replaceState(null, "", location.pathname + (params.size ? "?" + params : "") + location.hash);
  const openCard = tries => {
    const card = [...document.querySelectorAll("#catalogGrid [data-exercise]")].find(item => item.dataset.exercise === wanted);
    if (card && location.hash === "#catalog") card.click();
    else if (tries > 0 && location.hash === "#catalog") setTimeout(() => openCard(tries - 1), 100);
  };
  setTimeout(() => openCard(30), 0);
}

const grid = document.querySelector("#homeView .dashboard-grid");
if (grid) {
  const week = node("section", undefined, "home-week");
  week.setAttribute("aria-label", "השבוע שלי");
  const paths = node("section", undefined, "home-paths dashboard-section");
  const heading = node("div", undefined, "home-paths-head");
  const title = node("h2", "מסלולי סקילים");
  const all = node("a", "לכל המסלולים", "quiet-link");
  all.href = "./skills.html";
  heading.append(title, all);
  const rail = node("div", undefined, "path-rail");
  paths.append(heading, rail);
  const library = node("a", "ספריית התרגילים ובניית אימון", "secondary home-library");
  library.href = "./training.html#library";
  const today = node("section", undefined, "home-today");
  today.setAttribute("aria-label", "לוח האימונים להיום");
  grid.before(week, today);
  grid.after(paths, library);

  const renderToday = sessions => {
    let plans, training;
    try { plans = readPlans(localStorage); training = readTraining(localStorage); }
    catch { today.hidden = true; return; }
    today.hidden = false;
    const link = (text, href, className = "quiet-link") => {
      const el = node("a", text, className);
      el.href = href;
      return el;
    };
    const slot = describeSlot(plans.week[new Date().getDay()], plans, training);
    const adherence = weekAdherence(plans, sessions);
    if (!adherence.planned) {
      today.replaceChildren(link("קביעת לוח אימונים שבועי", "./plans.html"));
      return;
    }
    const title = node("strong", slot ? "היום: " + slot.name : "היום מנוחה לפי הלוח");
    const detail = node("span", (slot ? slot.count + " תרגילים · " : "") + "השבוע " + adherence.done + " מתוך " + adherence.planned);
    const actions = node("div", undefined, "home-today-actions");
    if (slot?.href) actions.append(link("להתחיל", slot.href, "secondary"));
    if (slot?.routine) {
      const start = node("button", "להתחיל", "secondary");
      start.type = "button";
      start.addEventListener("click", () => {
        try {
          if (startRoutine(localStorage, slot.routine).started) location.assign("./workout.html");
          else detail.textContent = "יש אימון באמצע. סיימו אותו קודם.";
        } catch { detail.textContent = "לא ניתן להתחיל את האימון. הנתונים לא שונו."; }
      });
      actions.append(start);
    }
    actions.append(link("ללוח", "./plans.html"));
    today.replaceChildren(title, detail, actions);
  };

  const render = () => {
    let sessions = [], marks = { version: 1, done: {} };
    try { sessions = readTraining(localStorage).sessions; } catch { /* the dashboard reports storage problems */ }
    try { marks = readSkillMarks(localStorage); } catch { /* unreadable marks stay untouched */ }
    week.replaceChildren(weekStrip(weekDays(sessions)));
    renderToday(sessions);
    rail.replaceChildren(...SKILL_PATHS.map(skill => {
      const state = pathState(skill, marks);
      const card = node("a", undefined, "path-card");
      card.href = "./skills.html?path=" + skill.id;
      const next = state.complete ? "כל השלבים סומנו" : state.steps[state.current].info.name;
      card.append(node("strong", skill.title), node("span", next),
        lineProgress(state.doneCount, state.steps.length, state.doneCount + " מתוך " + state.steps.length + " שלבים"));
      return card;
    }));
  };
  render();
  for (const type of ["storage", "hashchange", "pageshow"]) window.addEventListener(type, render);
}
