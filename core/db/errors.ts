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

const sqlState = /^[0-9A-Z]{5}$/;

/**
 * A Postgres error (optionally of one SQLSTATE). Duck-typed as well as by class: in the
 * production build the driver can be loaded in more than one chunk (an error of another copy of
 * the class fails `instanceof`) and class names are minified (its `name` is not
 * "PostgresError") — the guard's refusal then became a 500. A server error always carries its
 * SQLSTATE, its severity and the server routine that raised it.
 */
export function isDbError(error: unknown, code?: DbErrorCode): error is postgres.PostgresError {
  const candidate = error as { code?: unknown; severity?: unknown; routine?: unknown } | null;
  const isPostgres =
    error instanceof postgres.PostgresError ||
    (error instanceof Error &&
      typeof candidate?.code === "string" &&
      sqlState.test(candidate.code) &&
      typeof candidate.severity === "string" &&
      typeof candidate.routine === "string");
  return isPostgres && (code === undefined || (error as { code: string }).code === code);
}
