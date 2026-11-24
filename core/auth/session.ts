// The signed-in user of the current request (DIRECTRICES 2.4, 14.3). Every protected page,
// server action and route handler calls requireUser() before doing anything; it returns the
// Actor for withActor. One result per request (React cache), so `can` caches per request too.
import "server-only";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { cache } from "react";

import { authenticate, type AuthContext, type AuthResult } from "./authenticate";
import { loginPathFor } from "./next-path";
import { REQUEST_PATH_HEADER } from "./proxy-session";
import { lookupSession } from "./session-store";
import { createAuthClient } from "./supabase";

async function readClaims(): Promise<unknown> {
  const supabase = await createAuthClient();
  const { data, error } = await supabase.auth.getClaims();
  if (error || !data) return null;
  return data.claims;
}

const currentAuth = cache(async (): Promise<AuthResult> => {
  // Per request, never prerendered: the answer depends on cookies and on the clock.
  await connection();
  return authenticate({ readClaims, lookupSession, now: Date.now });
});

/** The signed-in user, or null for guests. For pages that work both ways (sign-in, i18n). */
export async function getCurrentUser(): Promise<AuthContext | null> {
  const result = await currentAuth();
  return result.ok ? result.context : null;
}

/**
 * The signed-in user; anyone else is sent to /login, which comes back to the current page after
 * signing in. Never returns for guests, expired or ended sessions and inactive users.
 */
export async function requireUser(): Promise<AuthContext> {
  const result = await currentAuth();
  if (result.ok) return result.context;
  const path = (await headers()).get(REQUEST_PATH_HEADER);
  redirect(loginPathFor(path));
}
