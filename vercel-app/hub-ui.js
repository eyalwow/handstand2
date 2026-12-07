// Small DOM helpers shared by the skills, progress and home sections.
export const node = (tag, text, className) => {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  if (className) el.className = className;
  return el;
};

// The line: one node per stage; filled stages are marked by the athlete.
export function lineProgress(done, total, label) {
  const line = node("div", undefined, "line-progress");
  line.setAttribute("role", "img");
  line.setAttribute("aria-label", label);
  for (let index = 0; index < total; index++) {
    const dot = node("i");
    if (index < done) dot.className = "done";
    else if (index === done) dot.className = "now";
    line.append(dot);
  }
  return line;
}

export const dayLetter = date => new Intl.DateTimeFormat("he-IL", { weekday: "narrow" }).format(date);

export function weekStrip(days) {
  const strip = node("ol", undefined, "week-strip");
  for (const day of days) {
    const item = node("li", undefined, day.total ? "trained" : "");
    item.append(node("span", dayLetter(day.date)), node("b", String(day.date.getDate())));
    item.setAttribute("aria-label", new Intl.DateTimeFormat("he-IL", { weekday: "long", day: "numeric", month: "long" }).format(day.date) +
      (day.total ? ": " + day.total + " אימונים נשמרו" : ": ללא אימון שמור"));
    strip.append(item);
  }
  return strip;
}
