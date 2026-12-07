import { exerciseName } from "./exercise-i18n.js";
import { t, legacyText } from "./i18n.js";
import { persistWithRetry } from "./analysis-history.js";
import { exerciseById } from "./analysis-catalog.js";
import { saveVariationObservation } from "./variation-history.js";
const reasons = {
  "choose-variation": t("front-lever-ui.choose-a-specific-variation"),
  "camera-angle": t("front-lever-ui.confirm-you-filmed-from-the-side"),
  "invalid-input": t("front-lever-ui.could-not-read-the-video-measurements"),
  "invalid-timing": t("front-lever-ui.frame-timestamps-are-discontinuous"),
  "no-hold": t("front-lever-ui.no-continuous-sufficiently-stable-hold-was"),
  "tracking-or-view":
    t("front-lever-ui.tracking-or-camera-angle-was-insufficient"),
};
export function renderFrontLever(result, host) {
  host.replaceChildren();
  const add = (tag, text) => {
    const node = document.createElement(tag);
    node.textContent = text;
    host.append(node);
  };
  add("h2", exerciseName(exerciseById(result.exerciseId)) || t("front-lever-ui.front-lever"));
  add("p", t("front-lever-ui.experimental-analysis-awaiting-validation-on-real"));
  add(
    "p",
    t("front-lever-ui.you-selected-the-variation-pose-tracking"),
  );
  if (result.status !== "observed") {
    add("p", reasons[result.reason] || t("front-lever-ui.insufficient-data-for-measurement"));
    return;
  }
  add(
    "p",
    t("front-lever-ui.possible-hold-observed-for-s-this", { p0: result.hold.seconds.toFixed(1) }),
  );
  if (Number.isFinite(result.hold.start) && Number.isFinite(result.hold.end))
    add(
      "p",
      t("front-lever-ui.samples-from-to-s-the-actual", { p0: result.hold.start.toFixed(1), p1: result.hold.end.toFixed(1) }),
    );
  if (!result.metrics) return;
  if (["left", "right"].includes(result.metrics.observedSide))
    add(
      "p",
      t("front-lever-ui.the-torso-and-arm-were-measured", { p0: result.metrics.observedSide === "left" ? t("front-lever-ui.left") : t("front-lever-ui.right") }),
    );
  const labels = {
    trunkTiltDegrees: t("front-lever-ui.torso-angle-from-horizontal"),
    elbowDegrees: t("front-lever-ui.elbow-angle"),
    shoulderDegrees: t("front-lever-ui.shoulder-angle"),
    hipDegrees: t("front-lever-ui.hip-angle"),
    leftKneeDegrees: t("front-lever-ui.left-knee-angle"),
    rightKneeDegrees: t("front-lever-ui.right-knee-angle"),
  };
  for (const [key, label] of Object.entries(labels))
    if (Number.isFinite(result.metrics[key]))
      add("p", t("front-lever-ui.2d-projection", { p0: label, p1: Math.round(result.metrics[key]) }));
  if (Number.isFinite(result.metrics.lineDeviationTorsoLengths))
    add(
      "p",
      t("front-lever-ui.ankle-offset-from-the-torso-line", { p0: result.metrics.lineDeviationTorsoLengths.toFixed(2) }),
    );
  if (Number.isFinite(result.metrics.trackingConfidence))
    add(
      "p",
      t("front-lever-ui.pose-landmark-confidence-during-this-window", { p0: Math.round(result.metrics.trackingConfidence * 100) }),
    );
  add(
    "p",
    t("front-lever-ui.review-knee-extension-only-when-the"),
  );
}
export function persistFrontLever(result, host) {
  if (result.status !== "observed") return;
  const date = new Date().toISOString(),
    id = crypto.randomUUID();
  persistWithRetry(host, () =>
    saveVariationObservation(localStorage, result, date, id),
  );
}
