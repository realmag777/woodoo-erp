// The sign-in, password reset and sign-out flows (DIRECTRICES 2.5, 14.3), with Supabase Auth,
// the rate limiter and the session store passed in, so every branch is unit-tested
// (core/auth/flows.test.ts). core/auth/actions.ts wires them to server actions.
//
// Rules kept here:
// - input is validated with Zod before anything else;
// - each attempt counts against its rate-limit buckets before Supabase Auth is called;
// - answers never tell whether an e-mail address has an account: one "invalid credentials"
//   message for wrong password, unknown e-mail and inactive user; "if the account exists, we
//   sent an e-mail" for every reset request;
// - logs carry outcomes and error codes only, never e-mail addresses, passwords or tokens.
import type { Logger } from "@/core/logger";

import { authenticate, type SessionRecord } from "./authenticate";
import type { AuthErrorKey, AuthFormState } from "./form-state";
import { resetConfirmBuckets, resetRequestBuckets, signInBuckets, type BucketHit } from "./limits";
import { safeNextPath } from "./next-path";
import {
  fieldErrorsOf,
  forgotPasswordSchema,
  resetPasswordSchema,
  signInSchema,
  type PasswordLinkType,
} from "./schemas";

export type { AuthErrorKey, AuthFormState } from "./form-state";

export type GatewayResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly code: string | null; readonly status: number | null };

/** The Supabase Auth calls the flows need (core/auth/gateway.ts implements it). */
export interface AuthGateway {
  /** Signs in; on success returns the verified claims of the new access token. */
  signInWithPassword(
    email: string,
    password: string,
  ): Promise<GatewayResult & { readonly claims?: unknown }>;
  /** "local" ends this session, "global" every session of the user. Clears the cookies. */
  signOut(scope: "local" | "global"): Promise<void>;
  requestPasswordReset(email: string, redirectTo: string | null): Promise<GatewayResult>;
  /** Exchanges the e-mail link's token for a short session (reset or password-setup link). */
  verifyRecovery(tokenHash: string, kind: PasswordLinkType): Promise<GatewayResult>;
  updatePassword(password: string): Promise<GatewayResult>;
}

export interface FlowDeps {
  readonly auth: AuthGateway;
  /** Counts one hit on a bucket; false when the bucket is over its limit. */
  hit(bucket: BucketHit): Promise<boolean>;
  lookupSession(sessionId: string, userId: string): Promise<SessionRecord | null>;
  now(): number;
  /** Waits `ms` milliseconds (refused sign-ins are padded to a fixed duration). */
  sleep(ms: number): Promise<void>;
  /** A number in [0, 1), for the jitter of that padding. */
  random(): number;
  readonly log: Pick<Logger, "info" | "warn">;
}

export interface RequestFacts {
  readonly ip: string;
  /** Our origin (verified same-origin request), for the link in the reset e-mail. */
  readonly origin: string | null;
}

export type FlowOutcome =
  | { readonly kind: "state"; readonly state: AuthFormState }
  | { readonly kind: "redirect"; readonly to: string };

const stay = (state: AuthFormState): FlowOutcome => ({ kind: "state", state });
const go = (to: string): FlowOutcome => ({ kind: "redirect", to });

const formError = (key: AuthErrorKey, email?: string): FlowOutcome =>
  stay({ status: "error", formError: key, ...(email !== undefined ? { email } : {}) });

const typedEmail = (raw: Record<string, unknown>) =>
  typeof raw.email === "string" ? raw.email.slice(0, 254) : undefined;

/** Counts the attempt in every bucket (all of them, so none can be skipped) → all within limits? */
async function withinLimits(deps: FlowDeps, buckets: BucketHit[]): Promise<boolean> {
  const results = await Promise.all(buckets.map((bucket) => deps.hit(bucket)));
  return results.every(Boolean);
}

const isAuthRateLimit = (result: GatewayResult) =>
  !result.ok && (result.status === 429 || result.code === "over_request_rate_limit");

export const noticePaths = {
  signedOut: "/login?notice=signed-out",
  resetDone: "/login?notice=reset-done",
} as const;

/**
 * Every refused sign-in answers after at least this long (plus jitter), whatever the reason, so
 * the response time does not tell an existing account (password hash checked, ~150 ms) from an
 * unknown e-mail (~110 ms). Well above the slowest refusal path measured locally.
 */
export const refusalFloorMs = 400;
export const refusalJitterMs = 100;

export async function signInFlow(
  raw: Record<string, unknown>,
  facts: RequestFacts,
  deps: FlowDeps,
): Promise<FlowOutcome> {
  const started = deps.now();
  const outcome = await attemptSignIn(raw, facts, deps);
  if (outcome.kind === "state") {
    const target = refusalFloorMs + Math.floor(deps.random() * refusalJitterMs);
    const wait = target - (deps.now() - started);
    if (wait > 0) await deps.sleep(wait);
  }
  return outcome;
}

async function attemptSignIn(
  raw: Record<string, unknown>,
  facts: RequestFacts,
  deps: FlowDeps,
): Promise<FlowOutcome> {
  const parsed = signInSchema.safeParse(raw);
  if (!parsed.success) {
    return stay({
      status: "error",
      fieldErrors: fieldErrorsOf(parsed.error),
      email: typedEmail(raw),
    });
  }
  const { email, password, next } = parsed.data;

  if (!(await withinLimits(deps, signInBuckets(email, facts.ip)))) {
    deps.log.warn("sign-in refused", { reason: "rate-limited" });
    return formError("rateLimited", email);
  }

  const result = await deps.auth.signInWithPassword(email, password);
  if (!result.ok) {
    deps.log.info("sign-in refused", { reason: result.code ?? "unknown", status: result.status });
    return formError(isAuthRateLimit(result) ? "rateLimited" : "invalidCredentials", email);
  }

  // Same checks as every later request: a deactivated user gets no session.
  const check = await authenticate({
    readClaims: async () => result.claims ?? null,
    lookupSession: deps.lookupSession,
    now: deps.now,
  });
  if (!check.ok) {
    await deps.auth.signOut("local");
    deps.log.info("sign-in refused", { reason: check.reason });
    return formError("invalidCredentials", email);
  }

  deps.log.info("signed in", { userId: check.context.user.id });
  return go(safeNextPath(next));
}

export async function forgotPasswordFlow(
  raw: Record<string, unknown>,
  facts: RequestFacts,
  deps: FlowDeps,
): Promise<FlowOutcome> {
  const parsed = forgotPasswordSchema.safeParse(raw);
  if (!parsed.success) {
    return stay({
      status: "error",
      fieldErrors: fieldErrorsOf(parsed.error),
      email: typedEmail(raw),
    });
  }
  const { email } = parsed.data;

  if (!(await withinLimits(deps, resetRequestBuckets(email, facts.ip)))) {
    deps.log.warn("password reset refused", { reason: "rate-limited" });
    return formError("rateLimited", email);
  }

  const redirectTo = facts.origin ? `${facts.origin}/reset-password` : null;
  const result = await deps.auth.requestPasswordReset(email, redirectTo);
  if (!result.ok) {
    // Unknown addresses are not an error for Supabase Auth, but its own limits are, and they
    // only trip for existing accounts (over_email_send_rate_limit): any failure, rate limits
    // included, is logged without the address and answered like a success, so the answer
    // cannot tell accounts apart. Only our own buckets above say "rate limited".
    deps.log.warn("password reset e-mail failed", {
      reason: result.code ?? "unknown",
      status: result.status,
    });
  }
  return stay({ status: "sent" });
}

export async function resetPasswordFlow(
  raw: Record<string, unknown>,
  facts: RequestFacts,
  deps: FlowDeps,
): Promise<FlowOutcome> {
  // The new password (policy, confirmation) is checked here, before the link's token is
  // verified: verifying spends the token, so the common mistakes must not reach that point.
  const parsed = resetPasswordSchema.safeParse(raw);
  if (!parsed.success) {
    const fieldErrors = fieldErrorsOf(parsed.error);
    // A broken token or link type is not something the user can fix in the form.
    if (fieldErrors.tokenHash || fieldErrors.kind) return formError("linkInvalid");
    return stay({ status: "error", fieldErrors });
  }

  if (!(await withinLimits(deps, resetConfirmBuckets(facts.ip)))) {
    deps.log.warn("password change refused", { reason: "rate-limited" });
    return formError("rateLimited");
  }

  const verified = await deps.auth.verifyRecovery(
    parsed.data.tokenHash,
    parsed.data.kind ?? "recovery",
  );
  if (!verified.ok) {
    deps.log.info("password change refused", { reason: verified.code ?? "unknown" });
    return formError(isAuthRateLimit(verified) ? "rateLimited" : "linkInvalid");
  }

  const updated = await deps.auth.updatePassword(parsed.data.password);
  if (!updated.ok) {
    // The recovery session must not outlive a failed change.
    await deps.auth.signOut("local");
    deps.log.info("password change refused", { reason: updated.code ?? "unknown" });
    // The token is spent now: the form cannot be sent again, only a new link helps.
    return formError(updated.code === "same_password" ? "resetSameAsOld" : "resetFailed");
  }

  // A new password ends every session, the recovery one included: sign in again.
  await deps.auth.signOut("global");
  deps.log.info("password changed", {});
  return go(noticePaths.resetDone);
}

export async function signOutFlow(deps: Pick<FlowDeps, "auth" | "log">): Promise<FlowOutcome> {
  await deps.auth.signOut("local");
  deps.log.info("signed out", {});
  return go(noticePaths.signedOut);
}
