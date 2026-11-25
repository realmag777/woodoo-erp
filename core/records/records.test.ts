import postgres from "postgres";
import { describe, expect, it } from "vitest";

import { PermissionError } from "../permissions/errors";
import { getMessages, locales } from "@/messages";

import { createAdapterRegistry, requireAdapter, type ModelAdapter } from "./adapter";
import { isWriteContext } from "./context";
import { constraintMessage, registerConstraintMessages, translateWriteError } from "./db-errors";
import { RecordError, recordErrorMessageKeys } from "./errors";
import { createPostgresOutbox } from "./outbox";
import { canonicalJson, changedEntries, sameValue } from "./values";

function lookup(messages: unknown, key: string): unknown {
  return key
    .split(".")
    .reduce<unknown>(
      (node, part) => (node as Record<string, unknown> | undefined)?.[part],
      messages,
    );
}

const adapter = (subject: string) => ({ subject }) as unknown as ModelAdapter;

function dbError(code: string): postgres.PostgresError {
  const error = Object.create(postgres.PostgresError.prototype) as postgres.PostgresError;
  Object.assign(error, { code, message: "select secret from somewhere" });
  return error;
}

describe("values", () => {
  it("compares on the JSON form, ignoring key order and undefined properties", () => {
    expect(sameValue({ a: 1, b: [1, { c: 2 }] }, { b: [1, { c: 2 }], a: 1 })).toBe(true);
    expect(sameValue({ a: 1, b: undefined }, { a: 1 })).toBe(true);
    expect(sameValue(new Date("2026-01-01T00:00:00Z"), "2026-01-01T00:00:00.000Z")).toBe(true);
    expect(sameValue(undefined, null)).toBe(true);
    expect(sameValue(1, "1")).toBe(false);
    expect(canonicalJson({ z: 1, a: 2 })).toBe('{"a":2,"z":1}');
  });

  it("keeps only the entries that change", () => {
    expect(changedEntries({ a: 1, b: "x", c: null }, { a: 1, b: "y", c: undefined, d: 0 })).toEqual(
      { b: "y", d: 0 },
    );
  });
});

describe("adapter registry", () => {
  it("finds adapters by subject and refuses unknown ones", () => {
    const registry = createAdapterRegistry([adapter("t_one"), adapter("t_two")]);
    expect(registry.get("t_two")?.subject).toBe("t_two");
    expect(registry.get("nope")).toBeUndefined();
    expect(() => requireAdapter(registry, "nope")).toThrow(
      expect.objectContaining({ code: "unknown_subject" }),
    );
  });

  it.each([["Bad"], ["t.dot.more"], ["crm."], [""]])("refuses the subject %j", (subject) => {
    expect(() => createAdapterRegistry([adapter(subject)])).toThrow(RecordError);
  });

  it("refuses a subject registered twice", () => {
    expect(() => createAdapterRegistry([adapter("t_one"), adapter("t_one")])).toThrow(
      expect.objectContaining({ code: "adapter_invalid" }),
    );
  });
});

describe("write errors", () => {
  it.each([
    ["42501", PermissionError, "forbidden"],
    ["23505", RecordError, "conflict"],
    ["23514", RecordError, "invalid"],
    ["22P02", RecordError, "invalid"],
  ] as const)("translates SQLSTATE %s without the SQL message", (code, type, expected) => {
    const translated = translateWriteError(dbError(code), "t_one");
    expect(translated).toBeInstanceOf(type);
    expect(translated).toMatchObject({ code: expected, params: { subject: "t_one" } });
    expect((translated as Error).message).not.toContain("secret");
  });

  it("names a model's refusal by its constraint, under its field, never replacing the core's", () => {
    registerConstraintMessages({
      t_mod_rule: { messageKey: "t_mod.errors.rule", field: "reason" },
      t_mod_record: { messageKey: "t_mod.errors.record" },
      core_profiles_last_admin: { messageKey: "t_mod.errors.hijack" },
    });
    const named = (constraint: string) =>
      Object.assign(dbError("23514"), { constraint_name: constraint });
    expect(translateWriteError(named("t_mod_rule"), "t_mod.thing")).toMatchObject({
      code: "invalid",
      issues: [{ field: "reason", messageKey: "t_mod.errors.rule" }],
    });
    expect(translateWriteError(named("t_mod_record"), "t_mod.thing")).toMatchObject({
      issues: [{ field: "values", messageKey: "t_mod.errors.record" }],
    });
    expect(constraintMessage(named("core_profiles_last_admin"))).toEqual({
      messageKey: "users.errors.lastAdmin",
    });
    expect(constraintMessage(named("t_mod_unknown"))).toBeNull();
    expect(constraintMessage(new Error("x"))).toBeNull();
  });

  it("passes anything else through", () => {
    const other = new Error("boom");
    expect(translateWriteError(other, "x")).toBe(other);
    const serious = dbError("53300");
    expect(translateWriteError(serious, "x")).toBe(serious);
  });
});

describe("record errors", () => {
  it.each(locales)("translates every record error key in %s", (locale) => {
    for (const key of Object.values(recordErrorMessageKeys)) {
      expect(typeof lookup(getMessages(locale), key), key).toBe("string");
    }
  });

  it("carries field issues", () => {
    const error = new RecordError(
      "invalid",
      {},
      { issues: [{ field: "name", messageKey: "validation.invalid" }] },
    );
    expect(error.issues).toHaveLength(1);
    expect(new RecordError("not_found").issues).toEqual([]);
  });

  it.each(locales)("translates every operation summary key in %s", (locale) => {
    for (const key of ["created", "updated", "deleted", "saved", "changeSet", "undo"]) {
      expect(typeof lookup(getMessages(locale), `operations.summary.${key}`), key).toBe("string");
    }
  });
});

describe("write context and outbox", () => {
  it("recognises a write context", () => {
    const tx = (() => undefined) as unknown;
    expect(isWriteContext({ tx, operationId: "x", actor: {} })).toBe(true);
    expect(isWriteContext(undefined)).toBe(false);
    expect(isWriteContext({ tx, operationId: "x", actor: null })).toBe(false);
    expect(isWriteContext({ tx: {}, operationId: "x", actor: {} })).toBe(false);
  });

  it("refuses an event without a write transaction", async () => {
    await expect(
      createPostgresOutbox().append("record.x.saved" as never, {} as never, { deliverable: false }),
    ).rejects.toMatchObject({ code: "outbox_without_transaction" });
  });
});
