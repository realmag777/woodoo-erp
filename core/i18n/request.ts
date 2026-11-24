// next-intl request configuration (registered in next.config.ts): the language of each request
// (profile → woodoo_locale cookie → es, DIRECTRICES 4.3), its messages and the company time zone.
import { cookies } from "next/headers";
import { getRequestConfig } from "next-intl/server";

import { getCurrentUser } from "@/core/auth/session";
import { getMessages } from "@/messages";

import { LOCALE_COOKIE, defaultTimeZone } from "./config";
import { resolveLocale } from "./resolve";

export default getRequestConfig(async () => {
  const [user, store] = await Promise.all([getCurrentUser(), cookies()]);
  const locale = resolveLocale({
    profile: user?.user.locale,
    cookie: store.get(LOCALE_COOKIE)?.value,
  });
  return { locale, messages: getMessages(locale), timeZone: defaultTimeZone };
});
