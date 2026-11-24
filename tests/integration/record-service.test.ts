import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { closeDb, withActor } from "@/core/db";
import { createHooks, type Hooks } from "@/core/hooks";
import { PermissionError } from "@/core/permissions";
import {
  beginOperation,
  createAdapterRegistry,
  createPostgresOutbox,
  emitRecordSaved,
  finishOperation,
  createRecordService,
  RecordError,
  type RecordService,
} from "@/core/records";
import {
  createFixtureModel,
  fixtureAdapter,
  systemUpdate,
  type FixtureModel,
} from "@/tests/fixtures/records/fixture-model";
import {
  closeFixtureDb,
  createTestUser,
  deleteSubjects,
  deleteTestUsers,
  fixtureDb,
  skipDb,
  type TestUser,
} from "@/tests/helpers/db";

// The record service (DIRECTRICES 1.9, 3.6, 9.2): one operation per save or remove, typed
// errors with i18n keys, permission refusal before any write, events in the same transaction.

describe.skipIf(skipDb)("record service", () => {
  let model: FixtureModel;
  let hooks: Hooks;
  let service: RecordService;
  let manager: TestUser;
  let warehouse: TestUser;
  let readonly: TestUser;
  let admin: TestUser;
  const failing = new Set<string>();
  const sql = () => fixtureDb();

  const operationsOf = (userId: string) =>
    sql()<
      { id: string; kind: string; status: string; record_count: number; summary: { key: string } }[]
    >`
      select id, kind, status, record_count, summary from app.core_operations
      where user_id = ${userId} and subject = ${model.subject}
      order by created_at
    `;
  const auditOf = (operationId: string) =>
    sql()<{ action: string; changed_fields: string[]; record_id: string }[]>`
      select action, changed_fields, record_id from app.core_audit_log
      where operation_id = ${operationId} order by id
    `;
  const outboxOf = (operationId: string) =>
    sql()<{ event: string; payload: Record<string, unknown>; deliverable: boolean }[]>`
      select event, payload, deliverable from app.core_event_outbox where operation_id = ${operationId}
    `;

  beforeAll(async () => {
    model = await createFixtureModel();
    hooks = createHooks({ outbox: createPostgresOutbox() });
    // A handler that fails on demand: its error must roll the whole write back.
    hooks.on(`record.${model.subject}.saved`, async ({ recordId }, context) => {
      if (failing.has(recordId) || (context?.tx && failing.has("*")))
        throw new Error("handler failed");
    });
    service = createRecordService({
      adapters: createAdapterRegistry([fixtureAdapter(model.subject)]),
      hooks,
    });
    [manager, warehouse, readonly, admin] = await Promise.all([
      createTestUser("manager"),
      createTestUser("warehouse"),
      createTestUser("readonly"),
      createTestUser("admin"),
    ]);
  });

  afterAll(async () => {
    await model.drop();
    await deleteTestUsers([manager, warehouse, readonly, admin]);
    await deleteSubjects([model.subject]);
    await closeFixtureDb();
    await closeDb();
  });

  it("creates a record as one applied operation with its audit entry and event", async () => {
    const result = await service.save(manager.actor, model.subject, {
      values: { name: "Camiseta", qty: 2 },
    });

    expect(result).toMatchObject({ created: true, changed: true });
    expect(result.record.values).toMatchObject({ name: "Camiseta", qty: 2 });
    const operations = (await operationsOf(manager.userId)).filter(
      (op) => op.id === result.operationId,
    );
    expect(operations).toEqual([
      expect.objectContaining({
        kind: "save",
        status: "applied",
        record_count: 1,
        summary: expect.objectContaining({ key: "operations.summary.created" }),
      }),
    ]);
    expect(await auditOf(result.operationId as string)).toEqual([
      expect.objectContaining({ action: "insert", record_id: result.record.id }),
    ]);
    expect(await outboxOf(result.operationId as string)).toEqual([
      {
        event: `record.${model.subject}.saved`,
        payload: {
          subject: model.subject,
          recordId: result.record.id,
          action: "create",
          operationId: result.operationId,
        },
        deliverable: false,
      },
    ]);
  });

  it("updates only what changed, and a save without changes writes nothing", async () => {
    const { record } = await service.save(manager.actor, model.subject, {
      values: { name: "Gorra", qty: 1 },
    });
    const updated = await service.save(manager.actor, model.subject, {
      id: record.id,
      values: { name: "Gorra", qty: 5 },
    });
    expect(updated).toMatchObject({ created: false, changed: true });
    expect(await auditOf(updated.operationId as string)).toEqual([
      expect.objectContaining({ action: "update", changed_fields: ["qty"] }),
    ]);

    const before = (await operationsOf(manager.userId)).length;
    const same = await service.save(manager.actor, model.subject, {
      id: record.id,
      values: { qty: 5 },
    });
    expect(same).toMatchObject({ operationId: null, changed: false });
    expect(await operationsOf(manager.userId)).toHaveLength(before);
  });

  it("removes a record with a soft delete in one operation", async () => {
    const { record } = await service.save(admin.actor, model.subject, {
      values: { name: "Bolsa" },
    });
    const removed = await service.remove(admin.actor, model.subject, record.id);

    expect(removed.record.deleted).toBe(true);
    expect(await auditOf(removed.operationId)).toEqual([
      expect.objectContaining({ action: "update", changed_fields: ["deleted_at"] }),
    ]);
    await expect(
      service.save(admin.actor, model.subject, { id: record.id, values: { qty: 1 } }),
    ).rejects.toMatchObject({
      code: "not_found",
    });
    await expect(service.remove(admin.actor, model.subject, record.id)).rejects.toMatchObject({
      code: "not_found",
    });
  });

  it("returns typed, localised validation errors and writes nothing", async () => {
    const before = (await operationsOf(manager.userId)).length;
    const error = await service
      .save(manager.actor, model.subject, { values: { name: "", qty: -1 } })
      .catch((reason: unknown) => reason);

    expect(error).toBeInstanceOf(RecordError);
    expect(error).toMatchObject({ code: "invalid", messageKey: "errors.records.invalid" });
    expect((error as RecordError).issues.map((issue) => issue.field).sort()).toEqual([
      "name",
      "qty",
    ]);
    expect(
      (error as RecordError).issues.every((issue) => issue.messageKey === "validation.invalid"),
    ).toBe(true);
    // Nothing about SQL or stacks in what a client would see.
    expect(
      JSON.stringify({ ...(error as RecordError), message: (error as Error).message }),
    ).not.toMatch(/select|insert|at .*\.ts/i);
    expect(await operationsOf(manager.userId)).toHaveLength(before);

    await expect(
      service.save(manager.actor, model.subject, { id: "nope", values: {} }),
    ).rejects.toMatchObject({
      code: "invalid",
      issues: [{ field: "id", messageKey: "validation.invalid" }],
    });
    await expect(
      service.save(manager.actor, model.subject, { values: "x" } as never),
    ).rejects.toMatchObject({ code: "invalid" });
    await expect(service.remove(manager.actor, model.subject, "nope")).rejects.toMatchObject({
      code: "invalid",
    });
    await expect(
      service.save(manager.actor, "no_such_model", { values: {} }),
    ).rejects.toMatchObject({
      code: "unknown_subject",
    });
  });

  it("refuses to change a locked record (9.2)", async () => {
    const [id] = await model.seed([{ name: "Factura emitida", locked: true }]);
    await expect(
      service.save(admin.actor, model.subject, { id: id as string, values: { qty: 9 } }),
    ).rejects.toMatchObject({
      code: "locked",
      params: { reason: "test.locked" },
    });
    await expect(service.remove(admin.actor, model.subject, id as string)).rejects.toMatchObject({
      code: "locked",
    });
    expect((await model.rows([id as string]))[0]).toMatchObject({ qty: 0, deleted_at: null });
  });

  it("refuses without permission before writing anything", async () => {
    const [id] = await model.seed([{ name: "Protegido" }]);
    for (const user of [warehouse, readonly]) {
      await expect(
        service.save(user.actor, model.subject, { values: { name: "No" } }),
      ).rejects.toBeInstanceOf(PermissionError);
      await expect(
        service.save(user.actor, model.subject, { id: id as string, values: { name: "No" } }),
      ).rejects.toMatchObject({ code: "forbidden" });
      expect(await operationsOf(user.userId)).toEqual([]);
    }
    // Write is not delete.
    await expect(service.remove(manager.actor, model.subject, id as string)).rejects.toMatchObject({
      code: "forbidden",
    });
    expect((await model.rows([id as string]))[0]).toMatchObject({
      name: "Protegido",
      deleted_at: null,
    });
  });

  it("answers not found for an unknown id", async () => {
    await expect(
      service.save(manager.actor, model.subject, {
        id: "00000000-0000-4000-8000-00000000f00d",
        values: { qty: 1 },
      }),
    ).rejects.toMatchObject({ code: "not_found", messageKey: "errors.records.notFound" });
  });

  const outboxCount = async () => {
    const [row] = await sql()<{ count: string }[]>`
      select count(*) from app.core_event_outbox where payload ->> 'subject' = ${model.subject}
    `;
    return Number(row?.count);
  };

  it("rolls the record and its operation back when a handler fails", async () => {
    const before = (await operationsOf(manager.userId)).length;
    const events = await outboxCount();
    failing.add("*");
    try {
      await expect(
        service.save(manager.actor, model.subject, { values: { name: "Revertido" } }),
      ).rejects.toThrow("handler failed");
    } finally {
      failing.delete("*");
    }
    expect(await sql()`select 1 from ${sql()(model.table)} where name = 'Revertido'`).toHaveLength(
      0,
    );
    expect(await operationsOf(manager.userId)).toHaveLength(before);
    expect(await outboxCount()).toBe(events);
  });

  it("writes outbox rows in the write transaction: they roll back with it", async () => {
    let operationId = "";
    await expect(
      withActor(manager.actor, async (tx) => {
        operationId = await beginOperation(tx, {
          kind: "save",
          subject: model.subject,
          summary: { key: "operations.summary.updated" },
        });
        const context = { tx, actor: manager.actor, operationId };
        await emitRecordSaved(hooks, context, model.subject, operationId, "update");
        // Visible inside the transaction (as its owner would see it after commit)...
        const [inside] = await tx<{ count: string }[]>`
          select count(*) from app.core_operations where id = ${operationId}
        `;
        expect(Number(inside?.count)).toBe(1);
        throw new Error("later step failed");
      }),
    ).rejects.toThrow("later step failed");
    // ...and gone with it.
    expect(await outboxOf(operationId)).toEqual([]);

    const committed = await withActor(manager.actor, async (tx) => {
      const id = await beginOperation(tx, {
        kind: "save",
        subject: model.subject,
        summary: { key: "operations.summary.updated" },
      });
      await emitRecordSaved(
        hooks,
        { tx, actor: manager.actor, operationId: id },
        model.subject,
        id,
        "update",
      );
      await finishOperation(tx, id, "applied");
      return id;
    });
    expect(await outboxOf(committed)).toHaveLength(1);
  });

  it("refuses an event emitted outside a write transaction", async () => {
    await expect(
      hooks.emit(`record.${model.subject}.saved`, {
        subject: model.subject,
        recordId: "x",
        action: "update",
        operationId: "x",
      }),
    ).rejects.toMatchObject({ code: "outbox_without_transaction" });
  });

  it("reports a database constraint the model let through as invalid input", async () => {
    const [id] = await model.seed([{ name: "Restricción" }]);
    // Another writer meanwhile: a value only the database refuses (the check on qty).
    await systemUpdate(model.table, id as string, { note: "x" });
    const lenient = createRecordService({
      adapters: createAdapterRegistry([
        {
          ...fixtureAdapter(model.subject),
          validate: (input) => ({ ok: true, values: input as Record<string, unknown> }),
        },
      ]),
      hooks,
    });
    await expect(
      lenient.save(admin.actor, model.subject, { id: id as string, values: { qty: -5 } }),
    ).rejects.toMatchObject({
      code: "invalid",
    });
  });
});
