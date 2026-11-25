// Database errors of a write, translated into typed core errors (DIRECTRICES 2.5): the client
// gets a code and an i18n key, never the SQL message. Anything else is rethrown and becomes a
// generic server error at the edge.
import { isDbError } from "../db";
import { PermissionError } from "../permissions/errors";

import { RecordError } from "./errors";

/**
 * Refusals the database names by constraint (a check, or a guard trigger raising with
 * `constraint = …`), with the i18n key that explains them to people, MCP and REST.
 */
const constraintMessageKeys: Readonly<Record<string, string>> = {
  core_custom_fields_limit: "errors.customFields.tooManyFields",
  core_settings_series_numbered: "settings.errors.seriesCounters",
  core_profiles_last_admin: "users.errors.lastAdmin",
  core_role_permissions_admin_kept: "users.errors.adminRoleKept",
  core_notes_edit_window: "timeline.errors.editWindow",
  core_notes_delete_window: "timeline.errors.deleteWindow",
  core_notes_mention_invalid: "timeline.errors.mentionInvalid",
};

/** The i18n key of a named database refusal, or null. */
export function constraintMessageKey(error: unknown): string | null {
  if (!isDbError(error)) return null;
  const name = (error as { constraint_name?: unknown }).constraint_name;
  return typeof name === "string" ? (constraintMessageKeys[name] ?? null) : null;
}

export function translateWriteError(error: unknown, subject: string): unknown {
  if (!isDbError(error)) return error;
  const code = error.code;
  // RLS, a missing grant or a guard trigger (e.g. a write outside an operation).
  if (code === "42501") return new PermissionError("forbidden", { subject }, { cause: error });
  if (code === "23505") return new RecordError("conflict", { subject }, { cause: error });
  const named = constraintMessageKey(error);
  if (named) {
    return new RecordError(
      "invalid",
      { subject },
      { cause: error, issues: [{ field: "values", messageKey: named }] },
    );
  }
  // Data exceptions (22…) and other integrity violations (23…): input the model's validation
  // let through but a database constraint refused.
  if (code.startsWith("22") || code.startsWith("23")) {
    return new RecordError("invalid", { subject }, { cause: error });
  }
  return error;
}
