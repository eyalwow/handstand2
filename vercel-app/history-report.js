import { evidenceTextInLocale } from "./analysis-evidence-i18n.js";
import { t, intl } from "./i18n.js";
// Read-only stored summaries. Legacy records contain no video or full metric report.
import { athleteHistory } from "./analysis-history.js";
import { holdBoundaryNote } from "./handstand-insights-ui.js";
import { presentationArtwork as analysisMediaFigure } from "./presentation-artwork.js";
import { renderFrontLever } from "./front-lever-ui.js";
const dialog = document.getElementById("historyReportDialog"),
  body = document.getElementById("historyReportBody");
const paragraph = (text) => {
  const p = document.createElement("p");
  p.textContent = text;
  body.append(p);
};
document
  .getElementById("closeHistoryReport")
  .addEventListener("click", () => dialog.close());
document.addEventListener("click", (event) => {
  const button = event.target.closest("[data-attempt-id]");
  if (!button) return;
  body.replaceChildren();
  try {
    const entry = athleteHistory(localStorage).entries.find(
      (row) => row.id === button.dataset.attemptId,
    );
    if (!entry) throw Error("missing");
    if (entry.exerciseId === "handstand") {
      body.append(analysisMediaFigure("handstand"));
      paragraph(
        t("history-report.handstand-2", { p0: new Date(entry.date).toLocaleString(intl) }),
      );
      if (Number.isFinite(entry.hold?.seconds))
        paragraph(t("history-report.measured-time-s", { p0: entry.hold.seconds.toFixed(1) }));
      if (
        Number.isFinite(entry.hold?.start) &&
        Number.isFinite(entry.hold?.end)
      )
        paragraph(holdBoundaryNote(entry.hold));
      if (Number.isFinite(entry.score))
        paragraph(t("history-report.experimental-technique-index-100", { p0: Math.round(entry.score) }));
      for (const item of Array.isArray(entry.evidence) ? entry.evidence : [])
        if (typeof item?.text === "string") paragraph(evidenceTextInLocale(item.text));
      const metrics = {
        banana: [t("history-report.shift-pelvis-from-body-length"), 100, "%"],
        sway: [t("history-report.pelvic-oscillation-from-body-length"), 100, "%"],
        shoulder: [t("history-report.aberration-from-shoulder-alignment"), 1, "°"],
        elbow: [t("history-report.elbow-straightening-aberration"), 1, "°"],
        lean: [t("history-report.tendency-from-the-vertical"), 1, "°"],
      };
      for (const [key, [label, factor, unit]] of Object.entries(metrics)) {
        if (Number.isFinite(entry.metrics?.[key]))
          paragraph(
            t("history-report.in-the-camera-plane", { p0: label, p1: (entry.metrics[key] * factor).toFixed(1), p2: unit }),
          );
      }
      paragraph(t("history-report.measurement-method", { p0: entry.model }));
    } else {
      body.append(analysisMediaFigure(entry.exerciseId));
      paragraph(new Date(entry.date).toLocaleString(intl));
      const host = document.createElement("section");
      body.append(host);
      renderFrontLever({ ...entry, status: "observed", score: null }, host);
      paragraph(
        t("history-report.an-experimental-measurement-saved-on-the"),
      );
    }
  } catch {
    paragraph(t("history-report.the-saved-measurement-could-not-be"));
  }
  dialog.showModal();
  document.getElementById("historyReportTitle").focus();
});
