// The system default language (DIRECTRICES 4.3): Settings stores it in app.core_settings; guests
// read it before signing in through app.default_language() as role `anon`. One read per request
// at most (React cache); a database problem falls back to the built-in default, so the sign-in
// page never breaks because of it.
import "server-only";

import { cache } from "react";

import { withAnonymous } from "../db";
import { isLocale, type Locale } from "../i18n/config";
import { logger } from "../logger";

export async function readDefaultLanguage(): Promise<Locale | null> {
  try {
    const [row] = await withAnonymous(
      (tx) => tx<{ language: string | null }[]>`select app.default_language() as language`,
    );
    return isLocale(row?.language) ? row.language : null;
  } catch (error) {
    logger.warn("default language unavailable", { error });
    return null;
  }
}

/** The Settings default language of this request, or null. */
export const systemDefaultLanguage = cache(readDefaultLanguage);
