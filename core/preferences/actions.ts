"use server";

// Preference cookies for anyone, signed in or not (docs/design.md 6.6, DIRECTRICES 4.3): theme
// and, for guests, language. They change only how pages look, hold no data and need no
// permission; the request must still come from our own pages (14.3) and carry a known value.
import { cookies, headers } from "next/headers";

import { preferenceCookieAttributes } from "@/core/auth/cookies";
import { isSameOrigin } from "@/core/auth/request";
import { LOCALE_COOKIE, isLocale } from "@/core/i18n/config";
import { runtimeMode } from "@/core/security/headers";

import { THEME_COOKIE, isTheme } from "./theme";

async function setPreference(name: string, value: string): Promise<void> {
  const store = await cookies();
  store.set(name, value, preferenceCookieAttributes(runtimeMode(process.env.NODE_ENV)));
}

export async function setThemeAction(formData: FormData): Promise<void> {
  const theme = formData.get("theme");
  if (!isSameOrigin(await headers()) || !isTheme(theme)) return;
  await setPreference(THEME_COOKIE, theme);
}

/** The guest language (cookie). Signed-in users keep theirs in the profile (switch: stage 2.7). */
export async function setLocaleAction(formData: FormData): Promise<void> {
  const locale = formData.get("locale");
  if (!isSameOrigin(await headers()) || !isLocale(locale)) return;
  await setPreference(LOCALE_COOKIE, locale);
}
