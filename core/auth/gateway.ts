// The AuthGateway of core/auth/flows.ts on Supabase Auth (@supabase/ssr, server only). Errors
// are reduced to Supabase's error code and HTTP status: messages from the Auth server never
// reach the user (DIRECTRICES 2.5).
import "server-only";

import { isAuthError, type AuthError, type SupabaseClient } from "@supabase/supabase-js";

import type { AuthGateway, GatewayResult } from "./flows";
import { createAuthClient } from "./supabase";

function failure(error: AuthError | null | unknown): GatewayResult {
  if (isAuthError(error)) {
    return { ok: false, code: error.code ?? null, status: error.status ?? null };
  }
  return { ok: false, code: null, status: null };
}

export function supabaseGateway(supabase: SupabaseClient): AuthGateway {
  return {
    async signInWithPassword(email, password) {
      const { data, error } = await supabase.auth.signInWithPassword({ email, password });
      if (error || !data.session) return failure(error);
      // Verify the new token like any later request does (signature, expiry).
      const verified = await supabase.auth.getClaims(data.session.access_token);
      if (verified.error || !verified.data) return failure(verified.error);
      return { ok: true, claims: verified.data.claims };
    },
    async signOut(scope) {
      const { error } = await supabase.auth.signOut({ scope });
      // signOut clears the cookies even when the server call fails (e.g. session already gone).
      if (error && error.status !== 401 && error.status !== 404) throw error;
    },
    async requestPasswordReset(email, redirectTo) {
      const { error } = await supabase.auth.resetPasswordForEmail(
        email,
        redirectTo ? { redirectTo } : {},
      );
      return error ? failure(error) : { ok: true };
    },
    async verifyRecovery(tokenHash) {
      const { data, error } = await supabase.auth.verifyOtp({
        type: "recovery",
        token_hash: tokenHash,
      });
      return error || !data.session ? failure(error) : { ok: true };
    },
    async updatePassword(password) {
      const { error } = await supabase.auth.updateUser({ password });
      return error ? failure(error) : { ok: true };
    },
  };
}

export async function createGateway(): Promise<AuthGateway> {
  return supabaseGateway(await createAuthClient());
}
