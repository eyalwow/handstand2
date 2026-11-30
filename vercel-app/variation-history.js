import { exerciseById } from "./analysis-catalog.js";
export const VARIATION_HISTORY_KEY = "movalyt-variation-observations-v1";
export function readVariationHistory(storage, exerciseId) {
  const raw = JSON.parse(storage.getItem(VARIATION_HISTORY_KEY) || "[]");
  if (!Array.isArray(raw)) throw Error("Invalid variation history");
  return raw
    .flatMap((x, index) =>
      x?.model === "front-lever-observation-v1" &&
      exerciseById(x.exerciseId)?.experimental &&
      x.validated === false &&
      typeof x.date === "string" &&
      Number.isFinite(Date.parse(x.date)) &&
      Number.isFinite(x.hold?.seconds) &&
      x.hold.seconds >= 1.5 &&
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
    result.validated !== false ||
    result.score !== null ||
    !exerciseById(result.exerciseId)?.experimental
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
  };
  const next = [...old, entry];
  storage.setItem(VARIATION_HISTORY_KEY, JSON.stringify(next));
  return entry;
}
