// Cookie policy (DIRECTRICES 14.3, docs/design.md 6.6). Session cookies are written by Supabase
// Auth through @supabase/ssr; whatever options it asks for, these attributes are forced: the
// browser's JavaScript never sees a session, cross-site requests do not carry it, and in
// production it only travels over HTTPS.
import type { RuntimeMode } from "@/core/security/headers";

export interface CookieAttributes {
  httpOnly?: boolean;
  sameSite?: "lax" | "strict" | "none" | boolean;
  secure?: boolean;
  path?: string;
  maxAge?: number;
  expires?: Date;
  domain?: string;
  priority?: "low" | "medium" | "high";
  partitioned?: boolean;
}

/** Attributes every session cookie gets, whatever the library proposes. */
export function sessionCookieAttributes(mode: RuntimeMode) {
  return {
    httpOnly: true,
    sameSite: "lax",
    secure: mode === "production",
    path: "/",
  } as const satisfies CookieAttributes;
}

/** Keeps the library's lifetime (maxAge / expires) and overrides everything security-relevant. */
export function enforceSessionCookie(
  options: CookieAttributes | undefined,
  mode: RuntimeMode,
): CookieAttributes {
  const { maxAge, expires } = options ?? {};
  return {
    ...(maxAge !== undefined ? { maxAge } : {}),
    ...(expires !== undefined ? { expires } : {}),
    ...sessionCookieAttributes(mode),
  };
}

const ONE_YEAR = 365 * 24 * 60 * 60;

/** Preference cookies (theme, language, later density and sidebar): 1 year, server-only. */
export function preferenceCookieAttributes(mode: RuntimeMode): CookieAttributes {
  return { ...sessionCookieAttributes(mode), maxAge: ONE_YEAR };
}
