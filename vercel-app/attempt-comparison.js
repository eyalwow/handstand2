import { readAnalysisHistory } from "./analysis-history.js";

const section = document.getElementById("attempt-comparison");
const first = document.getElementById("compare-first");
const second = document.getElementById("compare-second");
const output = document.getElementById("compare-output");
const formatDate = new Intl.DateTimeFormat("he-IL", { dateStyle: "short", timeStyle: "short" });
const formatSeconds = new Intl.NumberFormat("he-IL", { maximumFractionDigits: 1 });

let options = [];
function updateOptions() {
  let entries;
  try { entries = readAnalysisHistory(localStorage); }
  catch { entries = []; }
  options = entries.filter(entry => Number.isFinite(entry.hold?.seconds) && entry.hold.seconds > 0);
  section.hidden = options.length < 2;
  if (section.hidden) return;

  for (const [index, select] of [first, second].entries()) {
    const previous = select.value;
    select.replaceChildren(...options.map((entry, order) => {
      const choice = document.createElement("option");
      choice.value = entry.id;
      choice.textContent = formatDate.format(new Date(entry.date)) + " · ניסיון " + (options.length - order);
      return choice;
    }));
    select.value = options.some(entry => entry.id === previous) ? previous : options[index].id;
  }
  showComparison();
}

function showComparison() {
  const a = options.find(entry => entry.id === first.value);
  const b = options.find(entry => entry.id === second.value);
  output.replaceChildren();
  if (!a || !b) return;
  if (a.id === b.id) {
    output.textContent = "בחרו שני ניסיונות שונים.";
    return;
  }

  const pair = document.createElement("div");
  pair.className = "comparison-controls";
  for (const entry of [a, b]) {
    const item = document.createElement("div");
    const time = document.createElement("strong");
    time.textContent = formatSeconds.format(entry.hold.seconds) + " שניות";
    const coverage = document.createElement("p");
    const observed = entry.hold.startObserved === true && entry.hold.endObserved === true;
    coverage.textContent = observed ? "תחילת ההחזקה וסופה נצפו" : "נמדד מקטע מההחזקה";
    item.append(time, coverage);
    pair.append(item);
  }
  output.append(pair);
  if (a.model !== b.model) {
    const note = document.createElement("p");
    note.textContent = "הניסיונות נמדדו בגרסאות ניתוח שונות.";
    output.append(note);
  }
}

for (const select of [first, second]) select.addEventListener("change", showComparison);
for (const event of ["pageshow", "storage", "analysis-saved"]) window.addEventListener(event, updateOptions);
updateOptions();
