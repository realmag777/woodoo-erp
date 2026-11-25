// User administration (DIRECTRICES 1.9, 2.4, 2.6, 3.6; Settings > Users): create a user, deactivate
// and reactivate one, send a password reset e-mail. Every call first checks, as the signed-in
// administrator, the `users` capability and write on core.user (RLS checks the same again); only
// then does a system job call the Supabase Auth admin API (core/users/auth-admin.ts). The
// profile row changes through the record service: one operation each, audited as the
// administrator; deactivation and reactivation can be undone from the toast (an undo of one is
// the other). Ending the sessions and disabling the access keys of a deactivated user happen in
// the database on every path (app.core_profiles_deactivated), and the last active admin stays
// one (app.core_profiles_last_admin).
import "server-only";

import { z } from "zod";

import { passwordPolicy } from "../auth/schemas";
import type { Actor } from "../db";
import type { Engine } from "../engine";
import { logger } from "../logger";
import { can, requirePermission } from "../permissions/can";
import { rateLimit } from "../rate-limit";
import type { FieldIssue } from "../records/adapter";
import { RecordError } from "../records/errors";
import type { SaveResult } from "../records/service";

import { createAccount, removeAccount, sendRecoveryEmail } from "./auth-admin";
import { UsersError } from "./errors";
import { checkCreateUser, DISPLAY_NAME_MAX, type CreateUserIssues } from "./schema";

export const USER_SUBJECT = "core.user";
export const USERS_CAPABILITY = "users";

const log = logger.child({ area: "users" });

/** Admin actions (accounts, e-mails) per administrator and hour: far above real use. */
export const ADMIN_ACTIONS_PER_HOUR = 60;
/** Reset e-mails per user and hour, whoever asks. */
export const RESETS_PER_USER_PER_HOUR = 5;

/** May `actor` administer users (the `users` capability and write on core.user)? */
export async function canManageUsers(actor: Actor): Promise<boolean> {
  const [capability, model] = await Promise.all([
    can(actor, USERS_CAPABILITY, "write"),
    can(actor, USER_SUBJECT, "write"),
  ]);
  return capability && model;
}

async function requireUserAdmin(actor: Actor): Promise<void> {
  await requirePermission(actor, USERS_CAPABILITY, "write");
  await requirePermission(actor, USER_SUBJECT, "write");
}

async function withinAdminLimit(actor: Actor): Promise<void> {
  if (!(await rateLimit(`users-admin:${actor.userId}`, ADMIN_ACTIONS_PER_HOUR, 3600))) {
    throw new UsersError("rate_limited");
  }
}

const paramsOf: Readonly<Record<string, Readonly<Record<string, number>>>> = {
  tooLong: { max: DISPLAY_NAME_MAX },
  passwordTooShort: { min: passwordPolicy.min },
  passwordTooLong: { max: passwordPolicy.max },
};

function invalid(issues: readonly FieldIssue[]): RecordError {
  return new RecordError("invalid", { subject: USER_SUBJECT }, { issues });
}

function fieldIssues(issues: CreateUserIssues): FieldIssue[] {
  return Object.entries(issues).map(([field, key]) => {
    const params = paramsOf[key];
    return { field, messageKey: `validation.${key}`, ...(params ? { params } : {}) };
  });
}

export interface CreatedUser {
  readonly userId: string;
  readonly operationId: string | null;
  /** The password-setup e-mail was sent (access "invite"). */
  readonly invited: boolean;
}

/**
 * Creates a user: the Auth account (with a password, or invited by e-mail) and the profile.
 * `origin` is this site's origin (a verified same-origin request), for the e-mail link.
 */
export async function createUser(
  engine: Engine,
  actor: Actor,
  raw: unknown,
  origin: string,
): Promise<CreatedUser> {
  await requireUserAdmin(actor);
  const check = checkCreateUser(raw);
  if (!check.ok) throw invalid(fieldIssues(check.issues));
  const input = check.value;
  await withinAdminLimit(actor);

  const account = await createAccount({
    email: input.email,
    displayName: input.displayName,
    access: input.access,
    ...(input.password ? { password: input.password } : {}),
    redirectTo: `${origin}/reset-password`,
  });
  if (!account.ok) {
    log.warn("user account refused", { reason: account.reason, code: account.code });
    if (account.reason === "exists") {
      throw invalid([{ field: "email", messageKey: "users.errors.emailTaken" }]);
    }
    if (account.reason === "invalid_email") {
      throw invalid([{ field: "email", messageKey: "validation.emailInvalid" }]);
    }
    if (account.reason === "weak_password") {
      throw invalid([{ field: "password", messageKey: "users.errors.weakPassword" }]);
    }
    throw new UsersError("account_failed");
  }

  let saved: SaveResult;
  try {
    saved = await engine.records.insertInternal(
      actor,
      USER_SUBJECT,
      {
        id: account.id,
        values: {
          display_name: input.displayName,
          role: input.role,
          locale: input.locale,
          is_active: true,
        },
      },
      { summary: { key: "operations.summary.userCreated", params: { subject: USER_SUBJECT } } },
    );
  } catch (error) {
    // A profile for this id exists already: the account is not one this call made — keep it.
    if (error instanceof RecordError && error.code === "conflict") throw error;
    // No account without a profile: it could never sign in, and its e-mail would stay taken.
    await removeAccount(account.id).catch((cleanup: unknown) =>
      log.error("removing an account without profile failed", {
        userId: account.id,
        error: cleanup,
      }),
    );
    throw error;
  }
  log.info("user created", { userId: account.id, access: input.access });
  return { userId: account.id, operationId: saved.operationId, invited: input.access === "invite" };
}

const userIdSchema = z.uuid();

function userIdOf(raw: unknown): string {
  const parsed = userIdSchema.safeParse(raw);
  if (!parsed.success) throw new RecordError("not_found", { subject: USER_SUBJECT });
  return parsed.data;
}

/**
 * Deactivates (`active` false) or reactivates a user: one operation on the profile, undoable.
 * Deactivating also ends the user's sessions and disables their access keys (in the database);
 * reactivating brings neither back. The last active admin is refused (in the database).
 */
export async function setUserActive(
  engine: Engine,
  actor: Actor,
  userId: unknown,
  active: boolean,
): Promise<SaveResult> {
  await requireUserAdmin(actor);
  const id = userIdOf(userId);
  return engine.records.save(
    actor,
    USER_SUBJECT,
    { id, values: { is_active: active } },
    {
      summary: {
        key: active ? "operations.summary.userReactivated" : "operations.summary.userDeactivated",
        params: { subject: USER_SUBJECT },
      },
    },
  );
}

/** Sends the password reset e-mail to an active user. `origin` as for createUser. */
export async function sendPasswordReset(
  engine: Engine,
  actor: Actor,
  userId: unknown,
  origin: string,
): Promise<void> {
  await requireUserAdmin(actor);
  const id = userIdOf(userId);
  const found = await engine.data.get(actor, USER_SUBJECT, id);
  const email = found?.record.values.email;
  if (!found || typeof email !== "string" || email === "") {
    throw new RecordError("not_found", { subject: USER_SUBJECT });
  }
  if (found.record.values.is_active !== true) throw new UsersError("inactive");
  await withinAdminLimit(actor);
  if (!(await rateLimit(`users-reset:${id}`, RESETS_PER_USER_PER_HOUR, 3600))) {
    throw new UsersError("rate_limited");
  }
  const sent = await sendRecoveryEmail(email, `${origin}/reset-password`);
  if (!sent.ok) {
    log.warn("password reset e-mail failed", { userId: id, code: sent.code });
    throw new UsersError("email_failed");
  }
  log.info("password reset e-mail sent", { userId: id });
}
