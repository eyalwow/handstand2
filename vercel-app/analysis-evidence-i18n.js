import { legacyText, locale, t, locales } from "./i18n.js";

const escapeRegex = text => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Existing attempts store evidence as rendered Hebrew. Recognize only the
// known evidence formats, leaving unknown text from older builds readable.
const formats = Object.entries(locales.he.messages)
  .filter(([key, value]) => key.startsWith("legacy.") && /\{p\d+\}/.test(value))
  .filter(([key]) => /^legacy\.(evidence-|observed-|horizontal-waist-|near-the-end-of-the-measured|suggested-practice-)/.test(key))
  .map(([key, value]) => ({
    key,
    pattern: new RegExp("^" + value.split(/(\{p\d+\})/).map(part => {
      const variable = /^\{(p\d+)\}$/.exec(part);
      return variable ? "(?<" + variable[1] + ">.+?)" : escapeRegex(part);
    }).join("") + "$"),
  }));

export function evidenceTextInLocale(text) {
  if (locale === "he" || typeof text !== "string") return text;
  const known = legacyText(text);
  if (known !== text) return known;

  const suffix = ". אלה סימני תנועה, לא הוכחה לסיבת היציאה.";
  if (text.endsWith(suffix)) {
    const observations = text.slice(0, -suffix.length).split("; ").map(evidenceTextInLocale);
    return t("evidence.motion-signs", { observations: observations.join("; ") });
  }
  for (const { key, pattern } of formats) {
    const match = pattern.exec(text);
    if (match) {
      const values = Object.fromEntries(Object.entries(match.groups)
        .map(([name, value]) => [name, legacyText(value)]));
      return t(key, values);
    }
  }
  return text;
}
