// next-intl request configuration (registered in next.config.ts): the language of each request
// (profile → woodoo_locale cookie → Settings default → es, DIRECTRICES 4.3), its messages and the
// company time zone. The Settings default is read only when neither the profile nor the cookie
// decides (a guest's first visit).
import { cookies } from "next/headers";
import { getRequestConfig } from "next-intl/server";

import { getCurrentUser } from "@/core/auth/session";
import { systemDefaultLanguage } from "@/core/settings/language";
import { getMessages } from "@/messages";

import { LOCALE_COOKIE, defaultTimeZone } from "./config";
import { hasOwnChoice, resolveLocale } from "./resolve";

export default getRequestConfig(async () => {
  const [user, store] = await Promise.all([getCurrentUser(), cookies()]);
  const sources = { profile: user?.user.locale, cookie: store.get(LOCALE_COOKIE)?.value };
  const system = hasOwnChoice(sources) ? null : await systemDefaultLanguage();
  const locale = resolveLocale({ ...sources, system });
  return { locale, messages: getMessages(locale), timeZone: defaultTimeZone };
});
