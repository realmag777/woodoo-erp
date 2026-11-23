// Core translations. Stage 2 replaces this loader with the i18n library;
// the JSON files stay as they are (DIRECTRICES 4.1).
import en from "./en.json";
import es from "./es.json";

export const locales = ["es", "en"] as const;
export type Locale = (typeof locales)[number];

export const defaultLocale: Locale = "es";

export type Messages = typeof es;

const catalog: Record<Locale, Messages> = { es, en };

export function getMessages(locale: Locale = defaultLocale): Messages {
  return catalog[locale];
}
