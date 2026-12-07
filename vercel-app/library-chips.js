// One-tap category chips for the exercise library. Drives the existing select, so filtering is unchanged.
import { CATEGORIES } from "./exercise-library.js";
import { LIBRARY } from "./training-core.js";
import { node } from "./hub-ui.js";

const select = document.getElementById("library-category");
const filters = document.querySelector(".library-filters");
if (select && filters) {
  const row = node("div", undefined, "chip-row");
  row.setAttribute("role", "group");
  row.setAttribute("aria-label", "סינון מהיר לפי קטגוריה");
  const buttons = [["", "הכול"], ...CATEGORIES.map(name => [name, name])].map(([value, label]) => {
    const button = node("button", label, "chip");
    button.type = "button";
    button.dataset.value = value;
    button.addEventListener("click", () => {
      select.value = value;
      select.dispatchEvent(new Event("change", { bubbles: true }));
      sync();
    });
    return button;
  });
  const sync = () => buttons.forEach(button => button.setAttribute("aria-pressed", String(button.dataset.value === select.value)));
  row.append(...buttons);
  filters.before(row);
  select.addEventListener("change", sync);
  sync();
}

// From an exercise's details, start a saved routine that already contains it.
const detailTitle = document.getElementById("exercise-detail-title");
const detailContent = document.getElementById("exercise-detail-content");
if (detailTitle && detailContent) {
  const link = node("a", "הוספה לתוכנית שמורה חדשה", "detail-return routine-link");
  detailContent.after(link);
  const sync = () => {
    const id = Object.keys(LIBRARY).find(key => LIBRARY[key].name === detailTitle.textContent.trim());
    link.hidden = !id;
    if (id) link.href = "./plans.html?" + new URLSearchParams({ add: id });
  };
  new MutationObserver(sync).observe(detailTitle, { childList: true, characterData: true, subtree: true });
  sync();
}