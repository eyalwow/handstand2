import { evidenceTextInLocale } from "./analysis-evidence-i18n.js";
import { t, legacyText } from "./i18n.js";
const $ = (id) => document.getElementById(id);
const el = (tag, text, cls) => {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (cls) node.className = cls;
  return node;
};
const evidenceText = (item) =>
  (Number.isFinite(item.start)
    ? (t("handstand-insights-ui.s", { p0: item.start.toFixed(1), p1: item.end.toFixed(1) }) + " ")
    : "") + evidenceTextInLocale(item.text);
export function holdBoundaryNote({ start, end, startObserved, endObserved }) {
  const range = t("handstand-insights-ui.the-measurement-uses-samples-from-to", { p0: start.toFixed(1), p1: end.toFixed(1) });
  if (!startObserved && !endObserved)
    return t("handstand-insights-ui.neither-endpoint-of-the-hold-could", { p0: range });
  if (!startObserved) return t("handstand-insights-ui.the-start-of-the-hold-could", { p0: range });
  if (!endObserved) return t("handstand-insights-ui.the-end-of-the-hold-could", { p0: range });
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
    if(finding){moment.dataset.time=String(finding.start);moment.textContent=t("handstand-insights-ui.view-at-s", { p0: evidenceTextInLocale(finding.text), p1: finding.start.toFixed(1) });}
  }
  const h = holdTiming;
  $("holdDuration").hidden = false;
  const duration = $("holdDuration");
  duration.replaceChildren();
  duration.append(el("span", t("handstand-insights-ui.measured-hold-window"), "duration-label"));
  if (h) {
    const value = el("strong", null, "duration-value"),
      number = el("bdi", h.seconds.toFixed(1)),
      unit = el("span", t("handstand-insights-ui.s-2"));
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
    duration.append(el("strong", t("handstand-insights-ui.no-reliable-measurement"), "duration-unavailable"));
  $("coachBadge").textContent = t("handstand-insights-ui.on-device-analysis");
  $("coachStrength").textContent = legacyText(plan.strength);
  $("coachSummary").textContent = legacyText(plan.priority);
  const observations = $("coachObservations");
  observations.replaceChildren();
  const facts = plan.evidence.filter(
    (item) => !item.text.startsWith("נצפו כ־"),
  );
  for (const item of facts.slice(0, 2))
    observations.append(
      el("p", evidenceText(item), "coach-observation-finding"),
    );
  observations.append(el("p", legacyText(plan.ending), "ending-evidence"));
  if (timeline.ending?.possibleExplanation)
    observations.append(el("p", legacyText(plan.explanation), "coach-observation-cue"));
  const drills = $("coachDrills");
  drills.replaceChildren();
  for (const [i, d] of plan.drills.entries()) {
    const card = el("article", null, "coach-drill");
    card.append(
      el("h4", `${i + 1}. ${legacyText(d.name)}`, "coach-drill-name"),
      el("p", legacyText(d.instruction), "coach-drill-focus"),
    );
    drills.append(card);
  }
  $("reportTarget").hidden = !plan.target;
  const practice = drills.closest?.(".report-practice");
  if (practice) practice.hidden = !plan.drills.length;
  $("reportTargetText").textContent = evidenceTextInLocale(plan.target?.text) || "";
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
          ? t("handstand-insights-ui.the-kick-up-window-linked-to", { p0: Math.round(timeline.ascent.score) })
          : t("handstand-insights-ui.a-kick-up-was-detected-in")
        : t("handstand-insights-ui.no-kick-up-could-be-linked"),
      "note",
    ),
  );
  scope.append(
    el(
      "p",
      t("handstand-insights-ui.the-score-describes-measured-technique-it"),
      "note",
    ),
  );
  $("coachQuality").textContent = legacyText(plan.limitations);
  $("coachPanel").hidden = false;
  $("playerInsights").hidden = true;
  $("playerInsights").replaceChildren();
}
$("revokeCloudConsent")?.addEventListener("click", () =>
  queueMicrotask(() => {
    if (latest) renderHandstandInsights(latest.timeline, latest.plan, latest.holdTiming);
  }),
);
