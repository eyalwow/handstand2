// Read-only stored summaries. Legacy records contain no video or full metric report.
import { athleteHistory } from "./analysis-history.js";
import { handstandVariationNote } from "./handstand-variation.js";
import { holdBoundaryNote } from "./handstand-insights-ui.js";
import { presentationArtwork as analysisMediaFigure } from "./presentation-artwork.js";
import { renderHoldObservation } from "./front-lever-ui.js";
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
        "עמידת ידיים · " + new Date(entry.date).toLocaleString("he-IL"),
      );
      if (Number.isFinite(entry.hold?.seconds))
        paragraph("זמן שנמדד: " + entry.hold.seconds.toFixed(1) + " שנ׳");
      if (
        Number.isFinite(entry.hold?.start) &&
        Number.isFinite(entry.hold?.end)
      )
        paragraph(holdBoundaryNote(entry.hold));
      const shapeNote = handstandVariationNote(entry.poseShape, Boolean(entry.poseShape?.angles));
      if (shapeNote) paragraph(shapeNote);
      if (Number.isFinite(entry.score))
        paragraph("מדד טכניקה ניסיוני: " + Math.round(entry.score) + " / 100");
      for (const item of Array.isArray(entry.evidence) ? entry.evidence : [])
        if (typeof item?.text === "string") paragraph(item.text);
      const metrics = {
        banana: ["היסט אגן מאורך הגוף", 100, "%"],
        sway: ["תנודת אגן מאורך הגוף", 100, "%"],
        shoulder: ["סטייה מיישור כתף", 1, "°"],
        elbow: ["סטייה מיישור מרפק", 1, "°"],
        lean: ["נטייה מהאנך", 1, "°"],
      };
      for (const [key, [label, factor, unit]] of Object.entries(metrics)) {
        if (Number.isFinite(entry.metrics?.[key]))
          paragraph(
            label +
              " · " +
              (entry.metrics[key] * factor).toFixed(1) +
              unit +
              " בהיטל הצילום",
          );
      }
      paragraph("שיטת המדידה: " + entry.model);
    } else {
      body.append(analysisMediaFigure(entry.exerciseId));
      paragraph(new Date(entry.date).toLocaleString("he-IL"));
      const host = document.createElement("section");
      body.append(host);
      renderHoldObservation({ ...entry, status: "observed", score: null }, host);
      paragraph(
        "מדידה ניסיונית שנשמרה במכשיר. סרטון המקור אינו נשמר; אין כאן ציון ביצוע.",
      );
    }
  } catch {
    paragraph("לא ניתן לפתוח את המדידה השמורה. הנתונים הקיימים לא שונו.");
  }
  dialog.showModal();
  document.getElementById("historyReportTitle").focus();
});
