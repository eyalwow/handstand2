import { messages as en } from "./messages-en.js";
import { messages as he } from "./messages-he.js";

export const DEFAULT_LOCALE = "en";
export const LOCALE_KEY = "movalyt:locale";
export const locales = Object.freeze({
  en: Object.freeze({ name: "English", dir: "ltr", intl: "en-US", messages: en }),
  he: Object.freeze({ name: "עברית", dir: "rtl", intl: "he-IL", messages: he }),
});

export function resolveLocale(value) {
  return Object.hasOwn(locales, value) ? value : DEFAULT_LOCALE;
}

export function savedLocale() {
  try {
    return resolveLocale(globalThis.localStorage?.getItem(LOCALE_KEY));
  } catch {
    return DEFAULT_LOCALE;
  }
}

export const locale = savedLocale();
export const { dir, intl } = locales[locale];

export function translate(language, key, values = {}) {
  const catalog = locales[resolveLocale(language)].messages;
  const fallback = Object.hasOwn(en, key) ? en[key] : key;
  const message = Object.hasOwn(catalog, key) ? catalog[key] : fallback;
  return message.replace(/\{(\w+)\}/g, (token, name) =>
    Object.hasOwn(values, name) ? String(values[name]) : token);
}

export const t = (key, values) => translate(locale, key, values);

// Several legacy names double as data keys. Resolve display copy without changing
// those keys or rewriting training, workout and history records.
const legacyKeys = new Map(Object.entries(he)
  .filter(([key]) => key.startsWith("legacy."))
  .map(([key, value]) => [value, key]));

export function legacyTextFor(language, text) {
  if (typeof text !== "string" || language === "he") return text;
  const key = legacyKeys.get(text.trim().replace(/\s+/g, " "));
  return key ? translate(language, key) : text;
}

export const legacyText = text => legacyTextFor(locale, text);

export function searchLabels(text) {
  return [...new Set([text, legacyText(text), legacyTextFor(DEFAULT_LOCALE, text)])].join(" ");
}

export function localizePage(doc = document) {
  doc.documentElement.lang = locale;
  doc.documentElement.dir = dir;
  for (const element of doc.querySelectorAll("[data-i18n]")) {
    element.textContent = t(element.dataset.i18n);
  }
  for (const element of doc.querySelectorAll("[data-i18n-attrs]")) {
    for (const entry of element.dataset.i18nAttrs.split(" ")) {
      const [attribute, key] = entry.split(":");
      element.setAttribute(attribute, t(key));
    }
  }
}

export function bindLanguageSetting(doc = document) {
  const selector = doc.querySelector("#appLanguage");
  if (!selector) return;
  for (const [code, { name, dir }] of Object.entries(locales)) {
    const option = doc.createElement("option");
    option.value = code;
    option.textContent = name;
    option.lang = code;
    option.dir = dir;
    selector.append(option);
  }
  selector.value = locale;
  selector.addEventListener("change", () => {
    const next = resolveLocale(selector.value);
    if (next === locale) return;
    try {
      globalThis.localStorage.setItem(LOCALE_KEY, next);
    } catch {
      const status = doc.querySelector("#appLanguageStatus");
      status.textContent = t("settings.language-storage-error");
      selector.value = locale;
      return;
    }
    // Reinitialize every screen in the same language, including text already
    // rendered by modules. The current route and saved workout stay in place.
    globalThis.location.reload();
  });
}
