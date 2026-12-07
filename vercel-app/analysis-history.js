import { t } from "./i18n.js";
import { readVariationHistory } from "./variation-history.js";
export const ANALYSIS_HISTORY_KEY = "handstand-lab-analyses-v1";
function rows(storage) {
  const raw = JSON.parse(storage.getItem(ANALYSIS_HISTORY_KEY) ?? "[]");
  if (!Array.isArray(raw)) throw new Error("Invalid analysis history");
  return raw;
}
export function readAnalysisHistory(storage) {
  return rows(storage)
    .flatMap((entry, index) => {
      if (
        typeof entry?.date !== "string" ||
        !Number.isFinite(Date.parse(entry.date))
      )
        return [];
      const score =
        Number.isFinite(entry.score) && entry.score >= 0 && entry.score <= 100;
      const legacy =
        typeof entry.model === "string" &&
        /^(v2-|v3-fixed-|v4-observed-)/.test(entry.model) &&
        score;
      const measured =
        typeof entry.model === "string" &&
        entry.exerciseId === "handstand" &&
        typeof entry.id === "string" &&
        (score ||
          (Number.isFinite(entry.hold?.seconds) && entry.hold.seconds > 0));
      if (!legacy && !measured) return [];
      const row = {
        ...entry,
        id: typeof entry.id === "string" ? entry.id : "legacy-hs-" + index,
        exerciseId: "handstand",
      };
      if (!score) delete row.score;
      return [row];
    })
    .sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
}
export function athleteHistory(storage) {
  const entries = [],
    failures = [];
  for (const read of [readAnalysisHistory, readVariationHistory]) {
    try {
      entries.push(...read(storage));
    } catch {
      failures.push(read);
    }
  }
  return {
    entries: entries.sort((a, b) => Date.parse(b.date) - Date.parse(a.date)),
    partial: failures.length > 0,
  };
}
export function saveAttempt(storage, entry) {
  const existing = rows(storage);
  if (!existing.some((row) => row?.id === entry.id)) {
    storage.setItem(ANALYSIS_HISTORY_KEY, JSON.stringify([...existing, entry]));
  }
}
export function persistWithRetry(host, write) {
  const status = document.createElement("div");
  status.setAttribute("role", "status");
  host.replaceChildren(status);
  async function save() {
    status.replaceChildren();
    try {
      if (navigator.locks)
        await navigator.locks.request("movalyt-analysis-history", write);
      else write();
      window.dispatchEvent(new Event("analysis-saved"));
    } catch {
      const retry = document.createElement("button");
      retry.type = "button";
      retry.textContent = t("analysis-history.try-to-save-again");
      retry.onclick = save;
      status.append(
        (t("analysis-history.the-summary-is-not-saved-make") + " "),
        retry,
      );
    }
  }
  save();
}
