import { bindLanguageSetting, locale, localizePage, savedLocale } from "./i18n.js";

localizePage();
bindLanguageSetting();


// A page restored from the back/forward cache may predate a language change.
window.addEventListener("pageshow", event => {
  if (event.persisted && locale !== savedLocale()) window.location.reload();
});
