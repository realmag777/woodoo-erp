// Which language a request renders in (DIRECTRICES 4.3): the signed-in user's profile, then the
// guest cookie, then the system default from Settings (core_settings.default_language), then
// Spanish. Only languages with translation files count; anything else is skipped.
import { defaultLocale, isLocale, type Locale } from "./config";

export interface LocaleSources {
  /** `app.core_profiles.locale` of the signed-in user, if any. */
  profile?: string | null;
  /** Value of the `woodoo_locale` cookie, if any. */
  cookie?: string | null;
  /** The system default language from Settings, if it could be read. */
  system?: string | null;
}

/** True when the profile or the cookie decides, so the system default need not be read. */
export function hasOwnChoice({ profile, cookie }: LocaleSources): boolean {
  return isLocale(profile) || isLocale(cookie);
}

export function resolveLocale({ profile, cookie, system }: LocaleSources): Locale {
  if (isLocale(profile)) return profile;
  if (isLocale(cookie)) return cookie;
  if (isLocale(system)) return system;
  return defaultLocale;
}
