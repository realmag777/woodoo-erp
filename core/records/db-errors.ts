// Database errors of a write, translated into typed core errors (DIRECTRICES 2.5): the client
// gets a code and an i18n key, never the SQL message. Anything else is rethrown and becomes a
// generic server error at the edge.
import { isDbError } from "../db";
import { PermissionError } from "../permissions/errors";

import { RecordError } from "./errors";

/** The message of a named database refusal, and the field it is about (none: the record). */
export interface ConstraintMessage {
  readonly messageKey: string;
  readonly field?: string;
}

/**
 * Refusals the database names by constraint (a check, or a guard trigger raising with
 * `constraint = …`), with the i18n key that explains them to people, MCP and REST.
 */
const coreConstraintMessages: Readonly<Record<string, ConstraintMessage>> = {
  core_custom_fields_limit: { messageKey: "errors.customFields.tooManyFields" },
  core_profiles_last_admin: { messageKey: "users.errors.lastAdmin" },
  core_role_permissions_admin_kept: { messageKey: "users.errors.adminRoleKept" },
  core_notes_edit_window: { messageKey: "timeline.errors.editWindow" },
  core_notes_delete_window: { messageKey: "timeline.errors.deleteWindow" },
  core_notes_mention_invalid: { messageKey: "timeline.errors.mentionInvalid" },
};

// Those of the models (`constraintMessages` of a definition, checked when the model registry is
// built: `<module>_…` names, keys of the module's catalog). Filled when an engine is created.
const modelConstraintMessages = new Map<string, ConstraintMessage>();

/** Adds the named refusals of model definitions; a core name is never replaced. */
export function registerConstraintMessages(
  entries: Readonly<Record<string, ConstraintMessage>>,
): void {
  for (const [name, message] of Object.entries(entries)) {
    if (Object.hasOwn(coreConstraintMessages, name)) continue;
    modelConstraintMessages.set(name, {
      messageKey: message.messageKey,
      ...(message.field ? { field: message.field } : {}),
    });
  }
}

/** The message of a named database refusal, or null. */
export function constraintMessage(error: unknown): ConstraintMessage | null {
  if (!isDbError(error)) return null;
  const name = (error as { constraint_name?: unknown }).constraint_name;
  if (typeof name !== "string") return null;
  return Object.hasOwn(coreConstraintMessages, name)
    ? (coreConstraintMessages[name] as ConstraintMessage)
    : (modelConstraintMessages.get(name) ?? null);
}

/** The i18n key of a named database refusal, or null. */
export function constraintMessageKey(error: unknown): string | null {
  return constraintMessage(error)?.messageKey ?? null;
}

export function translateWriteError(error: unknown, subject: string): unknown {
  if (!isDbError(error)) return error;
  const code = error.code;
  // RLS, a missing grant or a guard trigger (e.g. a write outside an operation).
  if (code === "42501") return new PermissionError("forbidden", { subject }, { cause: error });
  if (code === "23505") return new RecordError("conflict", { subject }, { cause: error });
  // A link to a record that does not exist (or was never visible): said so, not a server error.
  if (code === "23503") {
    return new RecordError(
      "invalid",
      { subject },
      {
        cause: error,
        issues: [{ field: "values", messageKey: "errors.records.missingReference" }],
      },
    );
  }
  const named = constraintMessage(error);
  if (named) {
    return new RecordError(
      "invalid",
      { subject },
      { cause: error, issues: [{ field: named.field ?? "values", messageKey: named.messageKey }] },
    );
  }
  // Data exceptions (22…) and other integrity violations (23…): input the model's validation
  // let through but a database constraint refused.
  if (code.startsWith("22") || code.startsWith("23")) {
    return new RecordError("invalid", { subject }, { cause: error });
  }
  return error;
}
