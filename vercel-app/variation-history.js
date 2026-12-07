import { exerciseById } from "./analysis-catalog.js";
import { HORIZONTAL_HOLD_VERSION } from "./horizontal-hold-analysis.js";

function supportedObservation(result) {
  const exercise = exerciseById(result?.exerciseId);
  if (!exercise?.experimental) return false;
  return result.model === HORIZONTAL_HOLD_VERSION || result.model === "horizontal-hold-v1" ||
    (result.model === "front-lever-observation-v1" && exercise.familyId === "front-lever" &&
      exercise.assistance === "none" && exercise.baseVariation !== "super-advanced-tuck");
}
export const VARIATION_HISTORY_KEY = "movalyt-variation-observations-v1";
export function readVariationHistory(storage, exerciseId) {
  const raw = JSON.parse(storage.getItem(VARIATION_HISTORY_KEY) || "[]");
  if (!Array.isArray(raw)) throw Error("Invalid variation history");
  return raw
    .flatMap((x, index) =>
      supportedObservation(x) &&
      x.validated === false &&
      typeof x.date === "string" &&
      Number.isFinite(Date.parse(x.date)) &&
      Number.isFinite(x.hold?.seconds) &&
      x.hold.seconds >= 1.5 - 1e-9 &&
      (!exerciseId || x.exerciseId === exerciseId)
        ? [
            {
              ...x,
              exerciseName: exerciseById(x.exerciseId).name,
              id: x.id || "legacy-fl-" + index,
            },
          ]
        : [],
    )
    .sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
}
export function saveVariationObservation(
  storage,
  result,
  date = new Date().toISOString(),
  id = crypto.randomUUID(),
) {
  if (
    result.status !== "observed" ||
    !supportedObservation(result) ||
    result.variationStatus === "different" ||
    result.validated !== false ||
    result.score !== null ||
    !Number.isFinite(result.hold?.seconds) || result.hold.seconds < 1.5 - 1e-9
  )
    throw Error("Not an experimental observation");
  const old = JSON.parse(storage.getItem(VARIATION_HISTORY_KEY) ?? "[]");
  if (!Array.isArray(old)) throw Error("Invalid variation history");
  if (old.some((row) => row?.id === id))
    return old.find((row) => row?.id === id);
  // Dedicated key: never migrate, overwrite or compare legacy Handstand grades.
  const entry = {
    id,
    date,
    variation: exerciseById(result.exerciseId).variation,
    exerciseId: result.exerciseId,
    model: result.model,
    validated: false,
    hold: { ...result.hold, boundaryConfidence: "unverified" },
    metrics: result.metrics,
    detectedVariation: result.detectedVariation,
    variationStatus: result.variationStatus,
    declaredAssistance: result.declaredAssistance,
  };
  const next = [...old, entry];
  storage.setItem(VARIATION_HISTORY_KEY, JSON.stringify(next));
  return entry;
}
