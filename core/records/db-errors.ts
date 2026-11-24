// Database errors of a write, translated into typed core errors (DIRECTRICES 2.5): the client
// gets a code and an i18n key, never the SQL message. Anything else is rethrown and becomes a
// generic server error at the edge.
import { isDbError } from "../db";
import { PermissionError } from "../permissions/errors";

import { RecordError } from "./errors";

export function translateWriteError(error: unknown, subject: string): unknown {
  if (!isDbError(error)) return error;
  const code = error.code;
  // RLS, a missing grant or a guard trigger (e.g. a write outside an operation).
  if (code === "42501") return new PermissionError("forbidden", { subject }, { cause: error });
  if (code === "23505") return new RecordError("conflict", { subject }, { cause: error });
  // Data exceptions (22…) and other integrity violations (23…): input the model's validation
  // let through but a database constraint refused.
  if (code.startsWith("22") || code.startsWith("23")) {
    return new RecordError("invalid", { subject }, { cause: error });
  }
  return error;
}
