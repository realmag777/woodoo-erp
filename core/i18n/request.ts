// next-intl request configuration: the language of each request (profile → woodoo_locale cookie →
// Settings default → es, DIRECTRICES 4.3), its messages — the core's plus every module's under its
// id (module-messages.ts) — and the company time zone. The Settings default is read only when
// neither the profile nor the cookie decides (a guest's first visit). The app hands in the module
// list (app/_server/i18n-request.ts, registered in next.config.ts): the core knows no module.
import { cookies } from "next/headers";
import { getRequestConfig } from "next-intl/server";

import { getCurrentUser } from "@/core/auth/session";
import type { ModuleManifest } from "@/core/modules/types";
import { systemDefaultLanguage } from "@/core/settings/language";
import { getMessages } from "@/messages";

import { LOCALE_COOKIE, defaultTimeZone } from "./config";
import { withModuleMessages } from "./module-messages";
import { hasOwnChoice, resolveLocale } from "./resolve";

export function createRequestConfig(manifests: readonly ModuleManifest[]) {
  return getRequestConfig(async () => {
    const [user, store] = await Promise.all([getCurrentUser(), cookies()]);
    const sources = { profile: user?.user.locale, cookie: store.get(LOCALE_COOKIE)?.value };
    const system = hasOwnChoice(sources) ? null : await systemDefaultLanguage();
    const locale = resolveLocale({ ...sources, system });
    return {
      locale,
      messages: withModuleMessages(getMessages(locale), manifests, locale),
      timeZone: defaultTimeZone,
    };
  });
}
