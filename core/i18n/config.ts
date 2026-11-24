// Languages and formatting defaults (DIRECTRICES 4.3, 4.4). Plain module: usable on the server,
// in client components and in tests.

/** The enabled languages: those with translation files in messages/ (4.3). */
export const locales = ["es", "en"] as const;
export type Locale = (typeof locales)[number];

/** The last fallback: no profile, cookie or Settings default names a language (core/i18n/resolve). */
export const defaultLocale: Locale = "es";

/** Guests' language choice (DIRECTRICES 4.3); signed-in users keep theirs in the profile. */
export const LOCALE_COOKIE = "woodoo_locale";

/** The Intl locale of each language (docs/design.md 10). */
export const intlLocales: Record<Locale, string> = { es: "es-ES", en: "en-GB" };

/** Company time zone until Settings has one (docs/design.md 10). Dates are stored in UTC. */
export const defaultTimeZone = "Europe/Madrid";

export function isLocale(value: unknown): value is Locale {
  return typeof value === "string" && (locales as readonly string[]).includes(value);
}
