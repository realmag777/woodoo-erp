import { describe, expect, it } from "vitest";

import type { Tx } from "../db";
import {
  createAdapterRegistry,
  type AdapterRecord,
  type ModelAdapter,
  type UndoStrategy,
} from "../records/adapter";
import type { OperationRow } from "../records/operations";
import { getMessages, locales } from "@/messages";

import { changeErrorMessageKeys, exclusionMessageKeys, undoRefusalKeys } from "./errors";
import { planRequests, requestOf, type PlanRequest } from "./plan";
import { changeSetSchema, issuePaths, plannedChangeSetSchema } from "./schema";
import { changeSetHash, confirmationHash, newConfirmation } from "./token";
import { buildUndoPlan, checkUndoable, inWriteOrder, type AuditEntry } from "./undo";

// Pure parts of the engine, with an in-memory adapter (no database: `tx` is never used).
const tx = {} as Tx;
const A = "00000000-0000-4000-8000-00000000000a";
const B = "00000000-0000-4000-8000-00000000000b";
const C = "00000000-0000-4000-8000-00000000000c";

function lookup(messages: unknown, key: string): unknown {
  return key
    .split(".")
    .reduce<unknown>(
      (node, part) => (node as Record<string, unknown> | undefined)?.[part],
      messages,
    );
}

function memoryAdapter(
  subject: string,
  records: AdapterRecord[],
  extra: Partial<ModelAdapter> = {},
): ModelAdapter {
  return {
    subject,
    validate(input) {
      const values = input as Record<string, unknown>;
      if (typeof values.qty === "number" && values.qty < 0) {
        return { ok: false, issues: [{ field: "qty", messageKey: "validation.invalid" }] };
      }
      return { ok: true, values };
    },
    read: async (_tx, ids) => records.filter((record) => ids.includes(record.id)),
    insert: async () => records[0] as AdapterRecord,
    update: async () => null,
    softDelete: async () => null,
    restore: async () => null,
    lockedReason: (record) => (record.values.locked ? "test.locked" : null),
    ...extra,
  };
}

const record = (id: string, values: Record<string, unknown>, deleted = false): AdapterRecord => ({
  id,
  values,
  deleted,
  title: String(values.name ?? id),
});

describe("confirmation tokens", () => {
  it("are random, shown once and stored as a hash", () => {
    const first = newConfirmation();
    const second = newConfirmation();
    expect(first.plaintext).toMatch(/^wdc_[A-Za-z0-9_-]{43}$/);
    expect(first.plaintext).not.toBe(second.plaintext);
    expect(confirmationHash(first.plaintext)?.equals(first.hash)).toBe(true);
    expect(first.hash).toHaveLength(32);
  });

  it.each([[""], ["wdc_short"], [`wdk_${"a".repeat(43)}`], [42], [null]])("rejects %j", (value) => {
    expect(confirmationHash(value)).toBeNull();
  });

  it("hashes change sets independently of key order", () => {
    expect(
      changeSetHash({ a: 1, b: { c: 2, d: 3 } }).equals(changeSetHash({ b: { d: 3, c: 2 }, a: 1 })),
    ).toBe(true);
    expect(changeSetHash({ a: 1 }).equals(changeSetHash({ a: 2 }))).toBe(false);
  });
});

describe("change set schema", () => {
  it("accepts updates, creates and deletes", () => {
    const parsed = changeSetSchema.safeParse({
      subject: "t_x",
      items: [
        { op: "update", id: A, patch: { qty: 1 }, expected: { qty: 0 } },
        { op: "create", values: { name: "n" } },
        { op: "delete", id: B, subject: "t_y" },
      ],
    });
    expect(parsed.success).toBe(true);
  });

  it.each([
    [{ subject: "t_x", items: [] }, "items"],
    [{ subject: "t_x", items: [{ op: "update", id: A, patch: {} }] }, "items.0.patch"],
    [
      { subject: "t_x", items: [{ op: "update", id: A, patch: { "Bad key": 1 } }] },
      "items.0.patch.Bad key",
    ],
    [{ subject: "t_x", items: [{ op: "drop", id: A }] }, "items.0.op"],
    [{ subject: "t_x", kind: "undo", items: [{ op: "delete", id: A }] }, "kind"],
    // A module's own kind only through previewPlan (carried over from 7b).
    [{ subject: "t_x", kind: "sales_confirm", items: [{ op: "delete", id: A }] }, "kind"],
    [
      {
        subject: "t_x",
        items: [
          { op: "delete", id: A },
          { op: "delete", id: A },
        ],
      },
      "items.1.id",
    ],
    [{ subject: "t_x", items: [{ op: "delete", id: A }], extra: 1 }, ""],
  ])("refuses %j", (input, path) => {
    const parsed = changeSetSchema.safeParse(input);
    expect(parsed.success).toBe(false);
    if (!parsed.success && path) expect(issuePaths(parsed.error)).toContain(path);
  });

  it("parses stored plans strictly", () => {
    expect(
      plannedChangeSetSchema.safeParse({
        kind: "undo",
        subject: "t_x",
        summary: { key: "operations.summary.undo" },
        undoOf: A,
        items: [{ op: "restore", subject: "t_x", id: A, values: { qty: 1 } }],
      }).success,
    ).toBe(true);
    expect(
      plannedChangeSetSchema.safeParse({
        kind: "bulk",
        subject: "t_x",
        summary: { key: "x" },
        items: [],
      }).success,
    ).toBe(false);
  });
});

describe("planning", () => {
  const adapters = createAdapterRegistry([
    memoryAdapter("t_x", [
      record(A, { name: "A", qty: 1 }),
      record(B, { name: "B", qty: 2, deleted_at: "2026-01-01T00:00:00.000Z" }, true),
      record(C, { name: "C", qty: 3, locked: true }),
    ]),
  ]);

  it("plans strictly for a preview and leniently for apply", async () => {
    const requests: PlanRequest[] = [
      {
        op: "update",
        subject: "t_x",
        id: A,
        patch: { qty: 1, name: "A2" },
        expected: { name: "A" },
      },
      { op: "update", subject: "t_x", id: B, patch: { qty: 5 } },
      { op: "delete", subject: "t_x", id: C },
      { op: "restore", subject: "t_x", id: B, values: { qty: 2 } },
      { op: "cancel_create", subject: "t_x", id: B },
      { op: "restore", subject: "t_x", id: B, values: { qty: 2, deleted_at: null } },
      { op: "restore", subject: "t_x", id: A, values: { qty: 1 } },
    ];
    const strict = await planRequests(tx, adapters, requests, { lock: false, strict: true });
    expect(strict.planned.map((entry) => entry.item)).toEqual([
      { op: "update", subject: "t_x", id: A, patch: { name: "A2" }, before: { name: "A" } },
      // Undo of a delete brings the record back.
      { op: "restore", subject: "t_x", id: B, values: { qty: 2, deleted_at: null } },
    ]);
    expect(strict.planned[0]?.preview.changedSinceLoaded).toBeUndefined();
    expect(strict.excluded.map((item) => [item.index, item.reason])).toEqual([
      [1, "deleted"],
      [2, "locked"],
      // An undo of an earlier edit never writes onto a record deleted since.
      [3, "deleted"],
      [4, "deleted"],
      [6, "no_change"],
    ]);
    expect(strict.excluded[1]?.params).toEqual({ reason: "test.locked" });

    const lenient = await planRequests(tx, adapters, [requests[6] as PlanRequest], {
      lock: true,
      strict: false,
    });
    expect(lenient.planned.map((entry) => entry.item.op)).toEqual(["restore"]);
  });

  it("flags records that differ from what the caller saw", async () => {
    const plan = await planRequests(
      tx,
      adapters,
      [{ op: "update", subject: "t_x", id: A, patch: { qty: 9 }, expected: { qty: 7 } }],
      { lock: false, strict: true },
    );
    expect(plan.planned[0]?.preview).toMatchObject({ changedSinceLoaded: true, title: "A" });
  });

  it("flags a record whose version differs from the one the caller saw", async () => {
    const versioned = createAdapterRegistry([
      memoryAdapter("t_v", [{ ...record(A, { name: "A", qty: 7 }), version: "2" }]),
    ]);
    const request = (expectedVersion: string) =>
      planRequests(
        tx,
        versioned,
        [{ op: "update", subject: "t_v", id: A, patch: { qty: 9 }, expectedVersion }],
        { lock: false, strict: true },
      );
    expect((await request("1")).planned[0]?.preview.changedSinceLoaded).toBe(true);
    expect((await request("2")).planned[0]?.preview.changedSinceLoaded).toBeUndefined();
  });

  it("re-checks a planned update against its preview-time values", () => {
    expect(
      requestOf({ op: "update", subject: "t_x", id: A, patch: { qty: 2 }, before: { qty: 1 } }),
    ).toEqual({
      op: "update",
      subject: "t_x",
      id: A,
      patch: { qty: 2 },
      expected: { qty: 1 },
      // Stored values (by column): the model validates them as such.
      stored: true,
    });
    expect(requestOf({ op: "create", subject: "t_x", values: { qty: 2 } })).toEqual({
      op: "create",
      subject: "t_x",
      values: { qty: 2 },
      stored: true,
    });
    const restore = { op: "restore", subject: "t_x", id: A, values: {} } as const;
    expect(requestOf(restore)).toBe(restore);
  });

  it("excludes invalid creates with their issues and refuses unknown subjects", async () => {
    const plan = await planRequests(
      tx,
      adapters,
      [{ op: "create", subject: "t_x", values: { qty: -1 } }],
      {
        lock: false,
        strict: true,
      },
    );
    expect(plan.excluded).toEqual([
      expect.objectContaining({
        reason: "invalid",
        id: null,
        issues: [{ field: "qty", messageKey: "validation.invalid" }],
      }),
    ]);
    await expect(
      planRequests(tx, adapters, [{ op: "delete", subject: "t_none", id: A }], {
        lock: false,
        strict: true,
      }),
    ).rejects.toMatchObject({ code: "unknown_subject" });
  });
});

describe("undo planning", () => {
  const save = { kind: "save", id: "6b0f0000-0000-4000-8000-0000000000aa" };
  const operation = (overrides: Partial<OperationRow>): OperationRow => ({
    id: A,
    kind: "bulk",
    status: "applied",
    subject: "t_x",
    summary: { key: "x.y" },
    recordCount: 1,
    actorType: "human",
    userId: B,
    keyId: null,
    keyName: null,
    createdAt: new Date(),
    appliedAt: new Date(),
    undoOf: null,
    undoneBy: null,
    ...overrides,
  });

  it.each([
    [{ kind: "undo" }, "undo_of_undo"],
    [{ status: "undone" as const }, "already_undone"],
    [{ undoneBy: C }, "already_undone"],
    [{ status: "failed" as const }, "not_undoable"],
    [{ status: "applying" as const }, "not_undoable"],
  ])("refuses an operation %j", (overrides, code) => {
    expect(() => checkUndoable(operation(overrides))).toThrow(expect.objectContaining({ code }));
  });

  it("accepts applied and partial operations", () => {
    expect(() => checkUndoable(operation({}))).not.toThrow();
    expect(() => checkUndoable(operation({ status: "partial" }))).not.toThrow();
  });

  const entry = (
    id: number,
    recordId: string,
    action: AuditEntry["action"],
    before: object | null,
    after: object | null,
    changed: string[],
  ): AuditEntry => ({
    id,
    subject: "t_x",
    recordId,
    action,
    before: before as Record<string, unknown> | null,
    after: after as Record<string, unknown> | null,
    changedFields: changed,
  });

  it("restores the first before-values of every changed field, last record first", async () => {
    const adapters = createAdapterRegistry([
      memoryAdapter("t_x", [record(A, { name: "A", qty: 5 }), record(B, { name: "B" })]),
    ]);
    const plan = await buildUndoPlan(
      tx,
      adapters,
      [
        entry(1, A, "update", { qty: 1, name: "A0" }, { qty: 2, name: "A0" }, ["qty"]),
        entry(2, B, "insert", null, { name: "B" }, ["name"]),
        entry(3, A, "update", { qty: 2, name: "A0" }, { qty: 3, name: "A" }, ["name", "qty"]),
      ],
      save,
    );
    expect(plan.requests).toEqual([
      { op: "cancel_create", subject: "t_x", id: B },
      { op: "restore", subject: "t_x", id: A, values: { name: "A0", qty: 1 } },
    ]);
    expect([...(plan.touched.get(`t_x:${A}`) ?? [])].sort()).toEqual(["name", "qty"]);
    expect(plan.titles.get(`t_x:${A}`)).toBe("A");
  });

  it("uses the model's compensating change set", async () => {
    const strategy = (
      current: AdapterRecord,
      before: Record<string, unknown>,
      after: Record<string, unknown>,
    ): UndoStrategy => ({
      compensate: {
        subject: "t_x",
        items: [
          {
            op: "update",
            id: current.id,
            patch: { qty: Number(current.values.qty) + Number(before.qty) - Number(after.qty) },
          },
        ],
      },
    });
    const adapters = createAdapterRegistry([
      memoryAdapter("t_x", [record(A, { qty: 5 })], { undoStrategy: strategy }),
    ]);
    const plan = await buildUndoPlan(
      tx,
      adapters,
      [entry(1, A, "update", { qty: 10 }, { qty: 4 }, ["qty"])],
      save,
    );
    expect(plan.requests).toEqual([{ op: "update", subject: "t_x", id: A, patch: { qty: 11 } }]);
  });

  it("compensates a creation when the model's strategy says so, and tells it the operation", async () => {
    const seen: unknown[] = [];
    const strategy = (
      current: AdapterRecord,
      before: Record<string, unknown>,
      after: Record<string, unknown>,
      context: { operationId: string; action: string },
    ): UndoStrategy => {
      seen.push({ before, after, context });
      return {
        compensate: {
          subject: "t_x",
          items: [{ op: "create", values: { qty: -Number(after.qty), reverses: current.id } }],
        },
      };
    };
    const adapters = createAdapterRegistry([
      memoryAdapter("t_x", [record(A, { qty: 3 })], { undoStrategy: strategy }),
    ]);
    const plan = await buildUndoPlan(
      tx,
      adapters,
      [entry(1, A, "insert", null, { qty: 3 }, ["qty"])],
      save,
    );
    expect(plan.requests).toEqual([
      { op: "create", subject: "t_x", values: { qty: -3, reverses: A } },
    ]);
    expect(seen).toEqual([
      { before: {}, after: { qty: 3 }, context: { operationId: save.id, action: "insert" } },
    ]);
    // No field is written back, so there is nothing an undo would overwrite.
    expect([...(plan.touched.get(`t_x:${A}`) ?? [])]).toEqual([]);
  });

  it("writes an undo's created records in each model's write order, after the rest", () => {
    const adapters = createAdapterRegistry([
      memoryAdapter("t_m", [], { writeOrder: (values) => String(values.product) }),
      memoryAdapter("t_x", []),
    ]);
    const requests = [
      { op: "create" as const, subject: "t_m", values: { product: "c" } },
      { op: "restore" as const, subject: "t_x", id: A, values: {} },
      { op: "create" as const, subject: "t_m", values: { product: "a" } },
      { op: "create" as const, subject: "t_x", values: { name: "z" } },
      { op: "create" as const, subject: "t_m", values: { product: "b" } },
    ];
    expect(inWriteOrder(adapters, requests)).toEqual([
      requests[1],
      requests[3],
      requests[2],
      requests[4],
      requests[0],
    ]);
  });

  it("still cancels a creation when the strategy answers restore", async () => {
    const adapters = createAdapterRegistry([
      memoryAdapter("t_x", [record(A, { qty: 3 })], { undoStrategy: () => "restore" }),
    ]);
    const plan = await buildUndoPlan(
      tx,
      adapters,
      [entry(1, A, "insert", null, { qty: 3 }, ["qty"])],
      save,
    );
    expect(plan.requests).toEqual([{ op: "cancel_create", subject: "t_x", id: A }]);
  });

  it.each([
    [
      "a refusing strategy",
      { undoStrategy: () => ({ refuse: "test.refused" }) },
      "test.refused",
      "update",
    ],
    ["a locked record", {}, "test.locked", "update"],
    ["a hard delete", {}, undoRefusalKeys.hardDelete, "delete"],
  ] as const)("refuses %s", async (_name, extra, reason, action) => {
    const locked = reason === "test.locked";
    const adapters = createAdapterRegistry([
      memoryAdapter("t_x", [record(A, { qty: 1, locked })], extra),
    ]);
    await expect(
      buildUndoPlan(
        tx,
        adapters,
        [entry(1, A, action, { qty: 0 }, action === "delete" ? null : { qty: 1 }, ["qty"])],
        save,
      ),
    ).rejects.toMatchObject({ code: "undo_refused", params: { reason } });
  });

  it("refuses a model without an adapter", async () => {
    await expect(
      buildUndoPlan(
        tx,
        createAdapterRegistry([]),
        [entry(1, A, "update", { qty: 0 }, { qty: 1 }, ["qty"])],
        save,
      ),
    ).rejects.toMatchObject({
      code: "undo_refused",
      params: { reason: undoRefusalKeys.notSupported },
    });
  });
});

describe("change messages", () => {
  it.each(locales)("translates every change key in %s", (locale) => {
    const keys = [
      ...Object.values(changeErrorMessageKeys),
      ...Object.values(exclusionMessageKeys),
      ...Object.values(undoRefusalKeys),
      "changes.apply.batchFailed",
    ];
    for (const key of keys) expect(typeof lookup(getMessages(locale), key), key).toBe("string");
  });
});
