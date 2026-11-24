// The @supabase/ssr client factory, shared by server code (supabase.ts) and proxy.ts. No
// "server-only" marker here because the proxy bundle is not a React server bundle; nothing in
// the browser may import it (e2e/client-bundle.spec.ts checks the built client code).
import { createServerClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";

import { runtimeMode } from "@/core/security/headers";

import { enforceSessionCookie, sessionCookieAttributes, type CookieAttributes } from "./cookies";

export interface CookieToSet {
  name: string;
  value: string;
  options: CookieAttributes;
}

export interface CookieAdapter {
  getAll(): Array<{ name: string; value: string }>;
  /** Writes refreshed or cleared session cookies; may be absent where cookies are read-only. */
  setAll(cookies: CookieToSet[], headers: Record<string, string>): void;
}

function supabaseEnv(): { url: string; key: string } {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) {
    throw new Error("SUPABASE_URL / SUPABASE_PUBLISHABLE_KEY are not set: run `npm run env:local`");
  }
  return { url, key };
}

/** An auth client over any cookie store; every cookie it writes is forced to our policy. */
export function createAuthClientWith(adapter: CookieAdapter): SupabaseClient {
  const { url, key } = supabaseEnv();
  const mode = runtimeMode(process.env.NODE_ENV);
  return createServerClient(url, key, {
    cookieOptions: sessionCookieAttributes(mode),
    cookies: {
      getAll: () => adapter.getAll(),
      setAll: (list, headers) =>
        adapter.setAll(
          list.map(({ name, value, options }) => ({
            name,
            value,
            options: enforceSessionCookie(options as CookieAttributes, mode),
          })),
          headers,
        ),
    },
  });
}
