// Supabase Auth on the server only (DIRECTRICES 14.3): @supabase/ssr with the session in
// httpOnly cookies. There is no Supabase client in the browser and no NEXT_PUBLIC_ Supabase
// variable; the publishable key stays on the server too. Create a new client per request.
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";

import { createAuthClientWith } from "./supabase-client";

/**
 * An auth client for server components, server actions and route handlers. In a server
 * component cookies are read-only: a refresh there could not be stored, which is why proxy.ts
 * refreshes the session before any page renders.
 */
export async function createAuthClient(): Promise<SupabaseClient> {
  const store = await cookies();
  return createAuthClientWith({
    getAll: () => store.getAll().map(({ name, value }) => ({ name, value })),
    setAll: (list) => {
      try {
        for (const { name, value, options } of list) store.set(name, value, options);
      } catch {
        // Server component render: cookies are read-only here; proxy.ts keeps them fresh.
      }
    },
  });
}
