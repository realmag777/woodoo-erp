// Server logic of the user administration actions (DIRECTRICES 2.4, 2.5, 4.1): create, deactivate
// and reactivate, password reset e-mail — as localized results for the browser. The app wraps
// them in server actions after authentication and the same-origin check; the service, the
// record service and RLS check every right again.
import "server-only";

import type { Actor } from "../db";
import type { Engine } from "../engine";
import { logger } from "../logger";
import { PermissionError } from "../permissions/errors";
import { RecordError } from "../records/errors";
import type { ViewContext } from "../views/format";
import { errorText } from "../views/record-actions";

import { UsersError } from "./errors";
import { createUser, sendPasswordReset, setUserActive } from "./service";
import type { CreateUserState, UserActionState } from "./view-types";

const log = logger.child({ area: "users" });

function localized(error: unknown, context: ViewContext): string {
  if (error instanceof UsersError) return context.t(error.messageKey);
  if (!(error instanceof PermissionError || error instanceof RecordError)) {
    log.error("user administration failed", { error });
  }
  return errorText(error, context);
}

/** Field issues of an `invalid` refusal, localized; null for any other error. */
function fieldErrorsOf(
  error: unknown,
  context: ViewContext,
): Record<string, readonly string[]> | null {
  if (!(error instanceof RecordError) || error.code !== "invalid" || error.issues.length === 0) {
    return null;
  }
  const result: Record<string, string[]> = {};
  for (const issue of error.issues) {
    const params = Object.fromEntries(
      Object.entries(issue.params ?? {}).map(([name, value]) => [
        name,
        typeof value === "number" ? context.formatters.number(value) : String(value),
      ]),
    );
    // The profile's own column names map back to the form's fields.
    const field = issue.field === "display_name" ? "displayName" : issue.field;
    (result[field] ??= []).push(context.t(issue.messageKey, params));
  }
  return result;
}

export async function createUserForView(
  engine: Engine,
  actor: Actor,
  raw: unknown,
  origin: string,
  context: ViewContext,
): Promise<CreateUserState> {
  try {
    const created = await createUser(engine, actor, raw, origin);
    return {
      status: "created",
      userId: created.userId,
      message: context.t(created.invited ? "users.create.invited" : "users.create.created"),
      at: Date.now(),
    };
  } catch (error) {
    const fieldErrors = fieldErrorsOf(error, context);
    if (fieldErrors) {
      return {
        status: "error",
        message: context.t("errors.records.invalid"),
        fieldErrors,
        at: Date.now(),
      };
    }
    return { status: "error", message: localized(error, context), at: Date.now() };
  }
}

export async function setUserActiveForView(
  engine: Engine,
  actor: Actor,
  userId: unknown,
  active: boolean,
  context: ViewContext,
): Promise<UserActionState> {
  try {
    const saved = await setUserActive(engine, actor, userId, active);
    return {
      status: "done",
      operationId: saved.operationId,
      message: context.t(
        !saved.changed
          ? "views.form.unchanged"
          : active
            ? "users.actions.reactivated"
            : "users.actions.deactivated",
      ),
    };
  } catch (error) {
    const fieldErrors = fieldErrorsOf(error, context);
    return {
      status: "error",
      message: fieldErrors
        ? Object.values(fieldErrors).flat().join(" ")
        : localized(error, context),
    };
  }
}

export async function sendPasswordResetForView(
  engine: Engine,
  actor: Actor,
  userId: unknown,
  origin: string,
  context: ViewContext,
): Promise<UserActionState> {
  try {
    await sendPasswordReset(engine, actor, userId, origin);
    return { status: "done", message: context.t("users.actions.resetSent") };
  } catch (error) {
    return { status: "error", message: localized(error, context) };
  }
}
