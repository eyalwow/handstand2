import { exerciseById } from "./analysis-catalog.js";
import { legacyText, t } from "./i18n.js";

export function variationName(exercise) {
  if (!exercise?.variationLabel) return "";
  if (exercise.assistance !== "band") return legacyText(exercise.variationLabel);
  const unassisted = exerciseById(exercise.familyId + "-" + exercise.baseVariation);
  return t("exercise.band-assisted-variation", { variation: variationName(unassisted) });
}

export function exerciseName(exercise) {
  if (!exercise) return "";
  if (exercise.id === "dip") return t("exercise.dip");
  return exercise.variationLabel
    ? t("exercise.family-variation", {
        family: legacyText(exerciseById(exercise.familyId)?.name),
        variation: variationName(exercise),
      })
    : legacyText(exercise.name);
}

export function filmingGuide(exercise) {
  // Catalog records assemble shared filming and band-assistance sentences.
  return exercise.filming.split(/(?<=\.)\s+(?=יש לכלול|כללו)/)
    .map(legacyText).join(" ");
}
