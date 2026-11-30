// Every e2e browser context starts as a guest who chose Spanish (cookie woodoo_locale=es, as the
// language switch sets it): the Settings default language is shared by the whole database, and
// the default-language test changes it for a moment while other tests run. A test of the default
// itself starts from an empty context instead.
import type { BrowserContext } from "@playwright/test";

export const guestSpanishCookie = {
  name: "woodoo_locale",
  value: "es",
  // Cookies are not per port: the e2e dev (3310) and production (3301) servers both get it.
  domain: "127.0.0.1",
  path: "/",
  expires: -1,
  httpOnly: true,
  secure: false,
  sameSite: "Lax" as const,
};

/** The storage state of every test context (playwright.config.ts). */
export const guestSpanish = { cookies: [guestSpanishCookie], origins: [] };

/** Puts the guest's language choice back, e.g. after clearCookies(). */
export async function chooseSpanish(context: BrowserContext): Promise<void> {
  await context.addCookies([guestSpanishCookie]);
}
