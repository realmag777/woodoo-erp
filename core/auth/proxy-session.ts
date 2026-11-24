// Session refresh in proxy.ts (DIRECTRICES 14.3). Access tokens live 10 minutes
// (supabase/config.toml jwt_expiry); before a page renders, an expiring token is exchanged for a
// new one here, because server components cannot write cookies. The refreshed cookies go both
// to the request (so this render sees them) and to the response (so the browser keeps them).
import type { NextRequest } from "next/server";

import { createAuthClientWith, type CookieToSet } from "./supabase-client";

/** Path and query of the request, for requireUser's `/login?next=…`; always set by proxy.ts. */
export const REQUEST_PATH_HEADER = "x-woodoo-path";

export interface SessionRefresh {
  cookies: CookieToSet[];
  headers: Record<string, string>;
  /**
   * The request carries a valid access token (after the refresh). A hint for early answers in
   * proxy.ts only; requireUser() decides (ended sessions, inactive users).
   */
  signedIn: boolean;
}

/** Supabase Auth session cookies are named `sb-<project ref>-auth-token` (possibly chunked). */
export function hasSessionCookie(request: Pick<NextRequest, "cookies">): boolean {
  return request.cookies.getAll().some(({ name }) => /^sb-.+-auth-token(?:\.\d+)?$/.test(name));
}

export async function refreshSession(request: NextRequest): Promise<SessionRefresh> {
  const result: SessionRefresh = { cookies: [], headers: {}, signedIn: false };
  if (!hasSessionCookie(request)) return result;

  const supabase = createAuthClientWith({
    getAll: () => request.cookies.getAll().map(({ name, value }) => ({ name, value })),
    setAll: (list, headers) => {
      for (const { name, value } of list) {
        if (value) request.cookies.set(name, value);
        else request.cookies.delete(name);
      }
      result.cookies.push(...list);
      Object.assign(result.headers, headers);
    },
  });
  // Refreshes when the access token is expired or about to; an invalid refresh token clears the
  // session cookies. Verification happens again where the result is used (requireUser).
  const { data, error } = await supabase.auth.getClaims();
  result.signedIn = !error && !!data?.claims;
  return result;
}
