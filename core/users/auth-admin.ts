// Supabase Auth admin API for user administration (DIRECTRICES 2.2, 2.7): creating an account,
// removing one whose profile could not be written, and sending a password e-mail. Each call is a
// system job — withSystem with a job listed in docs/service-role-usage.md — so the privileged
// access is named and logged; the caller (core/users/service.ts) has already checked, as the
// signed-in administrator, the `users` capability and write on core.user. Sign-up stays off:
// accounts exist only through here and the demo seed. Errors are reduced to a reason; messages
// of the Auth server never reach the user, and logs carry no e-mail address (14.9).
import "server-only";

import { createClient, isAuthError, type SupabaseClient } from "@supabase/supabase-js";

import { withSystem } from "../db";

import type { AccessMode } from "./schema";

function adminClient(): SupabaseClient {
  const url = process.env.SUPABASE_URL;
  const secretKey = process.env.SUPABASE_SECRET_KEY;
  if (!url || !secretKey) throw new Error("SUPABASE_URL and SUPABASE_SECRET_KEY must be set");
  return createClient(url, secretKey, {
    // Implicit flow: the e-mail's token hash is checked on our server (no PKCE verifier).
    auth: { persistSession: false, autoRefreshToken: false, flowType: "implicit" },
  });
}

export type AuthAdminFailure = "exists" | "invalid_email" | "weak_password" | "failed";

export type AuthAdminResult<T> =
  | ({ readonly ok: true } & T)
  | { readonly ok: false; readonly reason: AuthAdminFailure; readonly code: string | null };

/** Auth codes of an e-mail that has an account already (also a duplicate created meanwhile). */
const takenCodes: ReadonlySet<string> = new Set([
  "email_exists",
  "user_already_exists",
  "identity_already_exists",
  "conflict",
]);

/**
 * The reason of a failed Auth admin call. Two invitations of the same e-mail at once: the second
 * gets a "taken" code, or — when both passed the existence check — a unique violation the Auth
 * server reports as "already registered" (code-less on older servers): both mean "exists".
 */
export function authAdminFailure(error: unknown): {
  ok: false;
  reason: AuthAdminFailure;
  code: string | null;
} {
  const code = isAuthError(error) ? (error.code ?? null) : null;
  const message = error instanceof Error ? error.message : "";
  const reason: AuthAdminFailure =
    (code !== null && takenCodes.has(code)) ||
    /already (been )?registered|duplicate key/i.test(message)
      ? "exists"
      : code === "email_address_invalid" || code === "validation_failed"
        ? "invalid_email"
        : code === "weak_password"
          ? "weak_password"
          : "failed";
  return { ok: false, reason, code };
}

export interface NewAccount {
  readonly email: string;
  readonly displayName: string;
  readonly access: AccessMode;
  readonly password?: string;
  /** Where the password-setup link leads (our /reset-password), for access "invite". */
  readonly redirectTo: string;
}

/**
 * Creates the Auth account: confirmed with the given password, or invited — Supabase Auth sends
 * the password-setup e-mail (supabase/templates/invite.html).
 */
export function createAccount(account: NewAccount): Promise<AuthAdminResult<{ id: string }>> {
  return withSystem("users-create", async (tx) => {
    // One creation per e-mail at a time (held until this job ends, after the Auth call): a second
    // one at the same moment waits and then finds the account.
    await tx`select pg_advisory_xact_lock(hashtext(${`users-create:${account.email.toLowerCase()}`}))`;
    // An existing account is never touched: an invitation to it would re-send its e-mail and
    // hand back that account (one reads one row of auth.users, by e-mail, nothing else).
    const taken = await tx`
      select 1 from auth.users where lower(email) = lower(${account.email}) and deleted_at is null
    `;
    if (taken.length > 0) return { ok: false, reason: "exists", code: null };
    const auth = adminClient().auth.admin;
    const metadata = { display_name: account.displayName };
    const { data, error } =
      account.access === "password"
        ? await auth.createUser({
            email: account.email,
            password: account.password,
            email_confirm: true,
            user_metadata: metadata,
          })
        : await auth.inviteUserByEmail(account.email, {
            data: metadata,
            redirectTo: account.redirectTo,
          });
    if (error || !data.user) return authAdminFailure(error);
    return { ok: true, id: data.user.id };
  });
}

/** Removes an account created just before, whose profile could not be written. */
export async function removeAccount(id: string): Promise<void> {
  await withSystem("users-create", async () => {
    const { error } = await adminClient().auth.admin.deleteUser(id);
    if (error) throw error;
  });
}

/** Sends the password reset e-mail (supabase/templates/recovery.html) to `email`. */
export function sendRecoveryEmail(
  email: string,
  redirectTo: string,
): Promise<AuthAdminResult<object>> {
  return withSystem("users-password-reset", async () => {
    const { error } = await adminClient().auth.resetPasswordForEmail(email, { redirectTo });
    return error ? authAdminFailure(error) : { ok: true };
  });
}
