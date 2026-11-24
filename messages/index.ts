// Core translations (DIRECTRICES 4.1, 4.2): one file per language, one top-level key per
// namespace. next-intl loads them per request (core/i18n/request.ts); modules ship their own
// files in modules/<id>/i18n/.
import { defaultLocale, locales, type Locale } from "@/core/i18n/config";

import en from "./en.json";
import es from "./es.json";

export { defaultLocale, locales, type Locale };

export type Messages = typeof es;

const catalog: Record<Locale, Messages> = { es, en };

export function getMessages(locale: Locale = defaultLocale): Messages {
  return catalog[locale];
}
