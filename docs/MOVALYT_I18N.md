# MOVALYT localization

MOVALYT defaults to English. The **App language** selector in **Settings and privacy** switches between English and Hebrew. The web app and the packaged Capacitor web app each remember the choice in their local storage. Changing languages reloads the current route with the new language. Saved workouts and analysis history use their existing storage formats and keys.

## Adding a language

1. Add a `vercel-app/messages-<language>.js` module with every key from `messages-en.js`. Keep the same named interpolation parameters, even if their order changes.
2. Import the catalog in `vercel-app/i18n.js` and register the language's self-name, BCP 47 format locale, and text direction. The settings selector reads these entries automatically.
3. Use `t(key, values)` in renderers. For static text, add `data-i18n="message.key"`. For accessible names and placeholders, use `data-i18n-attrs="aria-label:message.key placeholder:message.other-key"`. Use one text-only element per message so localization leaves controls and icons in place.
4. Keep new application text in the catalogs and keep stored IDs stable. The `legacy.*` keys translate existing content that also serves as an identifier or was stored as Hebrew text. Use the same canonical Hebrew source phrase for those lookups. Saved analysis evidence is displayed using the known report formats.
5. Use logical CSS properties such as `padding-inline-start`, `inset-inline-end`, and `text-align: start`. Use the app direction for navigation. Video timelines, elapsed timers, and pose geometry retain their own orientation.

Run `node --test tests/i18n.test.mjs` to catch missing messages, inconsistent interpolation, untranslated exercise data, and storage regressions. The repository's regular Node suite also runs these checks. From `mobile/`, run `npm run build && npm test` to confirm the catalogs and stylesheet are packaged locally.

## Review baseline

This branch is stacked on `feat/movalyt-athlete-completion` at `5fe08bc` (PR #51). The localization hooks in the athlete page templates and renderers are the integration points for concurrent design work. The package uses the same locale modules as the website. The legacy Lab, the separate Coach demo, and the internal design-review page are outside the MOVALYT athlete app.
