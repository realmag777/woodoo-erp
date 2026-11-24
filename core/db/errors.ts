// Postgres errors the services translate into core errors. Raw database errors never reach a
// client (DIRECTRICES 2.5): services map them, the rest become a generic server error.
import postgres from "postgres";

/** SQLSTATE codes the core reacts to. */
export const dbErrorCodes = {
  insufficientPrivilege: "42501", // RLS policy or grant refused, or a guard trigger
  uniqueViolation: "23505",
  invalidParameter: "22023",
} as const;

export type DbErrorCode = (typeof dbErrorCodes)[keyof typeof dbErrorCodes];

export function isDbError(error: unknown, code?: DbErrorCode): error is postgres.PostgresError {
  return error instanceof postgres.PostgresError && (code === undefined || error.code === code);
}
