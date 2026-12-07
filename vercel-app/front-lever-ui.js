import { persistWithRetry } from "./analysis-history.js";
import { exerciseById } from "./analysis-catalog.js";
import { saveVariationObservation } from "./variation-history.js";
import { horizontalHoldCue } from "./horizontal-hold-coaching.js";

const reasons = {
  "choose-variation": "יש לבחור וריאציה מפורשת.",
  "camera-angle": "יש לאשר צילום צד יציב לפני הניתוח.",
  "invalid-input": "נתוני הסרטון אינם תקינים.",
  "invalid-timing": "תזמון הפריימים אינו רציף.",
  "dynamic-pulling": "נצפה כיפוף מרפקים לפני החלון ואחריו כשהגו נשאר קרוב לאופק. למדידת פרונט לבר כדאי לצלם החזקה שבה הזרועות ישרות, עם כניסה ויציאה ברורות.",
  "no-hold": "לא נצפה רצף יציב עם גאומטריה מתאימה לתרגיל. כדאי לכלול כניסה, החזקה ויציאה בצילום.",
  "tracking-or-view": "המעקב או זווית הצילום אינם מספיקים למדידה. כדאי לכלול ידיים, גו ושתי רגליים.",
};
const labels = {
  trunkTiltDegrees: "נטיית הגו מהאופק",
  elbowDegrees: "זווית מרפק",
  shoulderDegrees: "זווית כתף",
  hipDegrees: "זווית ירך",
  leftKneeDegrees: "זווית ברך שמאל",
  rightKneeDegrees: "זווית ברך ימין",
};

export function renderHoldObservation(result, host) {
  host.replaceChildren();
  const add = (tag, text) => {
    const node = document.createElement(tag);
    node.textContent = text;
    host.append(node);
  };
  const exercise = exerciseById(result.exerciseId);
  add("h2", exercise?.name || "מדידת החזקה");
  add("p", "מדידה ניסיונית בהיטל דו־ממדי · ללא ציון");
  if (result.status !== "observed") {
    add("p", reasons[result.reason] || "אין מדידה מספקת.");
    return;
  }
  add("p", `חלון החזקה אפשרי שנצפה: ${result.hold.seconds.toFixed(1)} שנ׳.`);
  if (Number.isFinite(result.hold.start) && Number.isFinite(result.hold.end))
    add("p", `מ־${result.hold.start.toFixed(1)} עד ${result.hold.end.toFixed(1)} שנ׳ בסרטון. משך ההחזקה המלא עשוי להיות שונה.`);
  const detected = exerciseById(exercise?.familyId + "-" + result.detectedVariation);
  if (result.variationStatus === "compatible")
    add("p", result.detectedVariation === "lean"
      ? "נראתה הטיית כתפיים עם כפות רגליים בסמוך לגובה כפות הידיים בהיטל."
      : `מנח הרגליים בהיטל מתאים ל־${detected?.variationLabel}.` +
        (result.detectedVariation === "full" ? " פיסוק בעומק עשוי להיראות כשתי רגליים צמודות." : ""));
  else if (result.variationStatus === "different")
    add("p", `מנח הרגליים בהיטל נראה קרוב יותר ל־${detected?.variationLabel}. בדקו את הבחירה מול הסרטון.`);
  else
    add("p", "לא היה די מידע כדי להבדיל בין הווריאציות.");
  add("p", result.declaredAssistance === "band"
    ? "סומן שימוש בגומייה. מגע ועוצמת הסיוע דורשים סקירה."
    : "אחיזה, מגע ותמיכה דורשים סקירת וידאו.");
  if (!result.metrics) return;
  if (["left", "right"].includes(result.metrics.observedSide))
    add("p", `זוויות הגו והזרוע נמדדו בצד ${result.metrics.observedSide === "left" ? "שמאל" : "ימין"}.`);
  for (const [key, label] of Object.entries(labels))
    if (Number.isFinite(result.metrics[key]))
      add("p", `${label} · ${Math.round(result.metrics[key])}°`);
  if (Number.isFinite(result.metrics.lineDeviationTorsoLengths))
    add("p", `סטיית הקרסול מקו הגו · ${result.metrics.lineDeviationTorsoLengths.toFixed(2)} אורכי גו`);
  const cue = horizontalHoldCue(result, exercise);
  if (cue) add("p", cue);
}
export function persistHoldObservation(result, host) {
  if (result.status !== "observed") return;
  if (result.variationStatus === "different") {
    host.textContent = "החלון לא נשמר תחת הווריאציה שנבחרה. אפשר לבחור וריאציה אחרת ולנתח את הסרטון שוב.";
    return;
  }
  const date = new Date().toISOString(), id = crypto.randomUUID();
  persistWithRetry(host, () => saveVariationObservation(localStorage, result, date, id));
}
