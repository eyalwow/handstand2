const $ = (id) => document.getElementById(id);
const el = (tag, text, cls) => {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (cls) node.className = cls;
  return node;
};
const evidenceText = (item) =>
  (Number.isFinite(item.start)
    ? `${item.start.toFixed(1)}–${item.end.toFixed(1)} שנ׳: `
    : "") + item.text;
export function holdBoundaryNote({ start, end, startObserved, endObserved }) {
  const range = `הדגימות שנכללו במדידה הן מ־${start.toFixed(1)} עד ${end.toFixed(1)} שנ׳ בסרטון.`;
  if (!startObserved && !endObserved)
    return `${range} תחילת ההחזקה וסופה לא נקבעו בביטחון.`;
  if (!startObserved) return `${range} תחילת ההחזקה לא נקבעה בביטחון.`;
  if (!endObserved) return `${range} סוף ההחזקה לא נקבע בביטחון.`;
  return range;
}
let latest = null;
export function resetHandstandInsights() {
  latest = null;
  $("advancedReport").open = false;
  $("advancedOverlay").checked = false;
  document.querySelector(".overlay-options").open = false;
  for (const id of [
    "resultInsights",
    "playerInsights",
    "advancedEvidence",
    "coachObservations",
    "coachDrills",
  ])
    $(id).replaceChildren();
  $("resultInsights").hidden = true;
  $("playerInsights").hidden = true;
  $("reportTarget").hidden = true;
}
export function renderHandstandInsights(timeline, plan, holdTiming) {
  latest = { timeline, plan, holdTiming };
  $("resultQuality").hidden = true;
  const moment=$("resultMoment");
  const finding=plan.evidence.find(item=>Number.isFinite(item.start)&&Number.isFinite(item.end)&&!item.text.startsWith("נצפו כ־"));
  if(moment){
    moment.hidden=!finding;
    if(finding){moment.dataset.time=String(finding.start);moment.textContent=finding.text+" · לצפייה ב־"+finding.start.toFixed(1)+" שנ׳";}
  }
  const h = holdTiming;
  $("holdDuration").hidden = false;
  const duration = $("holdDuration");
  duration.replaceChildren();
  duration.append(el("span", "רצף החזקה שנמדד", "duration-label"));
  if (h) {
    const value = el("strong", null, "duration-value"),
      number = el("bdi", h.seconds.toFixed(1)),
      unit = el("span", "שנ׳");
    number.dir = "ltr";
    value.append(number, unit);
    duration.append(
      value,
      el(
        "small",
        holdBoundaryNote(h),
        "duration-note",
      ),
    );
  } else
    duration.append(el("strong", "לא נמדד בביטחון", "duration-unavailable"));
  $("coachBadge").textContent = "ניתוח מקומי";
  $("coachStrength").textContent = plan.strength;
  $("coachSummary").textContent = plan.priority;
  const observations = $("coachObservations");
  observations.replaceChildren();
  const facts = plan.evidence.filter(
    (item) => !item.text.startsWith("נצפו כ־"),
  );
  for (const item of facts.slice(0, 2))
    observations.append(
      el("p", evidenceText(item), "coach-observation-finding"),
    );
  observations.append(el("p", plan.ending, "ending-evidence"));
  if (timeline.ending?.possibleExplanation)
    observations.append(el("p", plan.explanation, "coach-observation-cue"));
  const drills = $("coachDrills");
  drills.replaceChildren();
  for (const [i, d] of plan.drills.entries()) {
    const card = el("article", null, "coach-drill");
    card.append(
      el("h4", `${i + 1}. ${d.name}`, "coach-drill-name"),
      el("p", d.instruction, "coach-drill-focus"),
    );
    drills.append(card);
  }
  $("reportTarget").hidden = !plan.target;
  const practice = drills.closest?.(".report-practice");
  if (practice) practice.hidden = !plan.drills.length;
  $("reportTargetText").textContent = plan.target?.text || "";
  const details = $("advancedEvidence");
  details.replaceChildren();
  for (const item of facts.slice(2))
    details.append(el("p", evidenceText(item), "note"));
  const scope = $("resultInsights");
  scope.replaceChildren();
  scope.hidden = false;
  scope.append(
    el(
      "p",
      timeline.ascent
        ? Number.isFinite(timeline.ascent.score)
          ? "בחלון העלייה ששויך לניסיון הזה חושב מדד של " +
            Math.round(timeline.ascent.score) +
            "/100."
          : "זוהתה עלייה באותו ניסיון. היא לא נכללה בציון."
        : "לא נמצאה עלייה שניתן לשייך בביטחון למקטע הזה.",
      "note",
    ),
  );
  scope.append(
    el(
      "p",
      "הציון מתייחס לטכניקה לפי המנוע הקיים. משך החזקה ותמיכת קיר אינם כלולים בו כמדדי סיבולת או עצמאות.",
      "note",
    ),
  );
  $("coachQuality").textContent = plan.limitations;
  $("coachPanel").hidden = false;
  $("playerInsights").hidden = true;
  $("playerInsights").replaceChildren();
}
$("revokeCloudConsent")?.addEventListener("click", () =>
  queueMicrotask(() => {
    if (latest) renderHandstandInsights(latest.timeline, latest.plan, latest.holdTiming);
  }),
);
