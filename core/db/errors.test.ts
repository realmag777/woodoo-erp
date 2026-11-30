// Database errors recognised in every bundle (user testing round 1, Testing of task A): in the
// production build an error of another copy of the driver's class failed `instanceof`, and a
// guard's refusal became a 500.
import { describe, expect, it } from "vitest";

import { RecordError } from "../records/errors";
import { registerConstraintMessages, translateWriteError } from "../records/db-errors";

import { isDbError } from "./errors";

/** As another, minified copy of the driver makes it: another class, its name mangled ("r"). */
function foreignPostgresError(fields: Record<string, string>): Error {
  return Object.assign(new Error("refused"), {
    name: "r",
    severity: "ERROR",
    routine: "exec_stmt_raise",
    ...fields,
  });
}

describe("isDbError", () => {
  it("recognises a Postgres error by its shape, not only its class", () => {
    const error = foreignPostgresError({ code: "23514" });
    expect(isDbError(error)).toBe(true);
    expect(isDbError(error, "23505")).toBe(false);
    expect(isDbError(Object.assign(new Error("x"), { code: "23514" }))).toBe(false);
    expect(isDbError({ code: "23514", severity: "ERROR", routine: "x" })).toBe(false);
    expect(isDbError(Object.assign(new Error("x"), { code: "23514", severity: "ERROR" }))).toBe(
      false,
    );
    expect(isDbError(foreignPostgresError({ code: "not a state" }))).toBe(false);
    expect(isDbError(null)).toBe(false);
  });

  it("translates a guard's refusal and a missing link into typed errors", () => {
    registerConstraintMessages({ test_orders_header_locked: { messageKey: "test.locks.header" } });
    const locked = translateWriteError(
      foreignPostgresError({ code: "23514", constraint_name: "test_orders_header_locked" }),
      "test.order",
    );
    expect(locked).toBeInstanceOf(RecordError);
    expect((locked as RecordError).issues[0]?.messageKey).toBe("test.locks.header");
    const missing = translateWriteError(
      foreignPostgresError({ code: "23503", constraint_name: "test_orders_customer_id_fkey" }),
      "test.order",
    );
    expect((missing as RecordError).issues[0]?.messageKey).toBe("errors.records.missingReference");
  });
});
