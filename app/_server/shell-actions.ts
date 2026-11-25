"use server";

// Server actions of the app shell (DIRECTRICES 2.4, 4.3, 14.3): the language switch and the
// command palette's record search. Each refuses cross-origin requests; the search authenticates
// (requireUser) and runs as the signed-in person under RLS, rate limited per person.
import { cookies, headers } from "next/headers";

import { preferenceCookieAttributes } from "@/core/auth/cookies";
import { isSameOrigin } from "@/core/auth/request";
import { getCurrentUser, requireUser } from "@/core/auth/session";
import { LOCALE_COOKIE } from "@/core/i18n/config";
import { logger } from "@/core/logger";
import { searchPalette } from "@/core/palette/search";
import type { PaletteSearchResult } from "@/core/palette/types";
import { can } from "@/core/permissions/can";
import { switchLanguage, type LanguageSwitchResult } from "@/core/preferences/language";
import { rateLimit } from "@/core/rate-limit";
import { runtimeMode } from "@/core/security/headers";
import { viewContext } from "@/core/views/format";

import { getEngine } from "./engine";

/** A signed-in person's language goes into their profile (one operation); a guest's into a cookie. */
export async function setLanguageAction(locale: unknown): Promise<LanguageSwitchResult> {
  if (!isSameOrigin(await headers())) return { status: "invalid" };
  const auth = await getCurrentUser();
  const engine = auth ? await getEngine() : null;
  return switchLanguage(
    {
      actor: auth?.actor ?? null,
      saveOwn: (actor, subject, values) => {
        if (!engine) throw new Error("no engine");
        return engine.records.saveOwn(actor, subject, values);
      },
      setCookie: async (value) => {
        const store = await cookies();
        store.set(
          LOCALE_COOKIE,
          value,
          preferenceCookieAttributes(runtimeMode(process.env.NODE_ENV)),
        );
      },
      onError: (error) => logger.error("language switch failed", { error }),
    },
    locale,
  );
}

/** Records the palette lists for `query` (models marked paletteSearch the person may read). */
export async function searchPaletteAction(query: unknown): Promise<PaletteSearchResult> {
  const { actor } = await requireUser();
  if (!isSameOrigin(await headers())) return { status: "error" };
  const [engine, context] = await Promise.all([getEngine(), viewContext()]);
  return searchPalette(
    {
      engine,
      can: (who, subject, level) => can(who, subject, level),
      rateLimit,
      label: (key) => context.t(key),
    },
    actor,
    query,
  );
}
