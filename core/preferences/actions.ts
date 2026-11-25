"use server";

// Preference cookies for anyone, signed in or not (docs/design.md 6.6, 8.3, DIRECTRICES 4.3): theme,
// sidebar width, list density and, for guests, language. They change only how pages look, hold no data and need no
// permission; the request must still come from our own pages (14.3) and carry a known value.
import { cookies, headers } from "next/headers";

import { preferenceCookieAttributes } from "@/core/auth/cookies";
import { isSameOrigin } from "@/core/auth/request";
import { LOCALE_COOKIE, isLocale } from "@/core/i18n/config";
import { runtimeMode } from "@/core/security/headers";

import { DENSITY_COOKIE, isDensity } from "./density";
import { SIDEBAR_COOKIE, isSidebarState } from "./sidebar";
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

/**
 * The guest language (cookie). Signed-in people keep theirs in the profile: the shell's switch
 * calls `setLanguageAction` in app/_server/shell-actions.ts (core/preferences/language.ts).
 */
export async function setLocaleAction(formData: FormData): Promise<void> {
  const locale = formData.get("locale");
  if (!isSameOrigin(await headers()) || !isLocale(locale)) return;
  await setPreference(LOCALE_COOKIE, locale);
}

/** The sidebar width from 1024 px: expanded or collapsed to a rail (docs/design.md 11.1). */
export async function setSidebarAction(formData: FormData): Promise<void> {
  const state = formData.get("sidebar");
  if (!isSameOrigin(await headers()) || !isSidebarState(state)) return;
  await setPreference(SIDEBAR_COOKIE, state);
}

/** List density: comfortable or compact rows (docs/design.md 8.3). */
export async function setDensityAction(formData: FormData): Promise<void> {
  const density = formData.get("density");
  if (!isSameOrigin(await headers()) || !isDensity(density)) return;
  await setPreference(DENSITY_COOKIE, density);
}
