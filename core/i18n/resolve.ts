// Which language a request renders in (DIRECTRICES 4.3): the signed-in user's profile, then the
// guest cookie, then the default. Stage 2.6 inserts the system default from Settings before the
// final fallback.
import { defaultLocale, isLocale, type Locale } from "./config";

export interface LocaleSources {
  /** `app.core_profiles.locale` of the signed-in user, if any. */
  profile?: string | null;
  /** Value of the `woodoo_locale` cookie, if any. */
  cookie?: string | null;
}

export function resolveLocale({ profile, cookie }: LocaleSources): Locale {
  if (isLocale(profile)) return profile;
  if (isLocale(cookie)) return cookie;
  return defaultLocale;
}
