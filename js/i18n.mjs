// Health page strings on the shared i18n module; the language is the suite's (<html lang>, set before first paint).
import { appI18n, applyStatic, watchLang } from "/shared/js/i18n-app.mjs";
import { STRINGS } from "./i18n-strings.mjs";

export const { t, i18n, locale } = appI18n(STRINGS);
if (globalThis.document) { applyStatic(t); watchLang(); }
