import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createChangeEngine, type ChangeEngine } from "@/core/changes";
import { closeDb } from "@/core/db";
import { createHooks } from "@/core/hooks";
import { PermissionError } from "@/core/permissions";
import {
  createAdapterRegistry,
  createPostgresOutbox,
  createRecordService,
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

// Undo (DIRECTRICES 3.6, 6.4, 13.2): the inverse of an operation from its audit entries,
// previewed and applied like any change, audited as its own operation.

describe.skipIf(skipDb)("undo", () => {
  let plain: FixtureModel;
  let stock: FixtureModel;
  let refusing: FixtureModel;
  let engine: ChangeEngine;
  let records: RecordService;
  let manager: TestUser;
  let sales: TestUser;
  let readonly: TestUser;
  let outsider: TestUser;
  const failUpdates = new Set<string>();
  const sql = () => fixtureDb();

  const update = (id: string, patch: Record<string, unknown>) => ({
    op: "update" as const,
    id,
    patch,
  });

  /** Previews and applies a change set as `user`; returns the operation id. */
  async function change(
    user: TestUser,
    subject: string,
    items: Parameters<ChangeEngine["preview"]>[1]["items"],
  ) {
    const preview = await engine.preview(user.actor, { subject, items });
    return (await engine.apply(user.actor, preview.token as string, preview.count)).operationId;
  }

  async function undo(user: TestUser, operationId: string) {
    const preview = await engine.previewUndo(user.actor, operationId);
    const result = await engine.apply(user.actor, preview.token as string, preview.count);
    return { preview, result };
  }

  beforeAll(async () => {
    // readonly gets write here (but has no `undo` capability); warehouse none.
    const levels = {
      admin: "delete",
      manager: "write",
      sales: "write",
      readonly: "write",
      warehouse: "none",
    };
    [plain, stock, refusing] = await Promise.all([
      createFixtureModel(levels),
      createFixtureModel(levels),
      createFixtureModel(levels),
    ]);
    const adapters = createAdapterRegistry([
      fixtureAdapter(plain.subject, { failUpdates }),
      // "Stock-like": quantities are never restored as a value, a compensating change is made.
      fixtureAdapter(stock.subject, {
        undoStrategy: (record, before, after) =>
          "qty" in before
            ? {
                compensate: {
                  subject: stock.subject,
                  items: [
                    {
                      op: "update",
                      id: record.id,
                      patch: {
                        qty: Number(record.values.qty) + Number(before.qty) - Number(after.qty),
                      },
                    },
                  ],
                },
              }
            : "restore",
      }),
      fixtureAdapter(refusing.subject, { undoStrategy: () => ({ refuse: "test.undoRefused" }) }),
    ]);
    const hooks = createHooks({ outbox: createPostgresOutbox() });
    engine = createChangeEngine({ adapters, hooks, batchSize: 2 });
    records = createRecordService({ adapters, hooks });
    [manager, sales, readonly, outsider] = await Promise.all([
      createTestUser("manager"),
      createTestUser("sales"),
      createTestUser("readonly"),
      createTestUser("warehouse"),
    ]);
  });

  afterAll(async () => {
    await Promise.all([plain.drop(), stock.drop(), refusing.drop()]);
    await deleteTestUsers([manager, sales, readonly, outsider]);
    await deleteSubjects([plain.subject, stock.subject, refusing.subject]);
    await closeFixtureDb();
    await closeDb();
  });

  it("restores exactly the before-values, as its own audited operation", async () => {
    const ids = (await plain.seed([
      { name: "U1", qty: 1 },
      { name: "U2", qty: 2 },
      { name: "U3", qty: 3 },
    ])) as string[];
    const operationId = await change(manager, plain.subject, [
      update(ids[0] as string, { qty: 10, note: "x" }),
      update(ids[1] as string, { name: "U2 nuevo" }),
      update(ids[2] as string, { qty: 30 }),
    ]);

    const { preview, result } = await undo(manager, operationId);
    expect(preview).toMatchObject({ operationId, count: 3, overwrites: [] });
    expect(preview.items.map((item) => item.op)).toEqual(["restore", "restore", "restore"]);
    // Last change first.
    expect(preview.items.map((item) => item.id)).toEqual([ids[2], ids[1], ids[0]]);
    expect(preview.items[2]?.changes).toEqual([
      { field: "note", before: "x", after: null },
      { field: "qty", before: 10, after: 1 },
    ]);
    expect(result).toMatchObject({ status: "applied", applied: 3, undoOf: operationId });

    expect((await plain.rows(ids)).map((row) => [row.name, row.qty, row.note])).toEqual([
      ["U1", 1, null],
      ["U2", 2, null],
      ["U3", 3, null],
    ]);
    const operations = await sql()`
      select id, kind, status, undo_of, undone_by, actor_type from app.core_operations
      where id in ${sql()([operationId, result.operationId])}
    `;
    expect(operations).toEqual(
      expect.arrayContaining([
        {
          id: operationId,
          kind: "bulk",
          status: "undone",
          undo_of: null,
          undone_by: result.operationId,
          actor_type: "human",
        },
        {
          id: result.operationId,
          kind: "undo",
          status: "applied",
          undo_of: operationId,
          undone_by: null,
          actor_type: "human",
        },
      ]),
    );
    const audit =
      await sql()`select record_id from app.core_audit_log where operation_id = ${result.operationId}`;
    expect(audit).toHaveLength(3);
  });

  it("undoes a single save: a create is cancelled (soft delete, the model has no status)", async () => {
    const created = await records.save(sales.actor, plain.subject, { values: { name: "Nuevo" } });
    const { preview, result } = await undo(sales, created.operationId as string);
    expect(preview.items).toEqual([
      expect.objectContaining({ op: "cancel_create", id: created.record.id }),
    ]);
    expect(result.written).toEqual([
      { subject: plain.subject, id: created.record.id, action: "cancel" },
    ]);
    expect((await plain.rows([created.record.id]))[0]?.deleted_at).not.toBeNull();
  });

  it("brings a soft-deleted record back", async () => {
    const admin = await createTestUser("admin");
    try {
      const { record } = await records.save(admin.actor, plain.subject, {
        values: { name: "Borrado" },
      });
      const removed = await records.remove(admin.actor, plain.subject, record.id);
      const { result } = await undo(admin, removed.operationId);
      expect(result.written).toEqual([
        { subject: plain.subject, id: record.id, action: "restore" },
      ]);
      expect((await plain.rows([record.id]))[0]?.deleted_at).toBeNull();
    } finally {
      await deleteTestUsers([admin]);
    }
  });

  it("compensates instead of restoring where the model says so", async () => {
    const [id] = (await stock.seed([{ name: "Taza", qty: 10 }])) as [string];
    const sold = await change(manager, stock.subject, [update(id, { qty: 4 })]);
    // Two more sold since.
    await records.save(manager.actor, stock.subject, { id, values: { qty: 2 } });

    const { preview, result } = await undo(manager, sold);
    expect(preview.items).toEqual([
      expect.objectContaining({
        op: "update",
        id,
        changes: [{ field: "qty", before: 2, after: 8 }],
      }),
    ]);
    expect(preview.overwrites).toEqual([
      expect.objectContaining({ subject: stock.subject, recordId: id, fields: ["qty"] }),
    ]);
    expect(result.applied).toBe(1);
    expect((await stock.rows([id]))[0]?.qty).toBe(8);
  });

  it("refuses when the model's strategy refuses or a record is locked", async () => {
    const [id] = (await refusing.seed([{ name: "Rehúsa" }])) as [string];
    const operationId = await change(manager, refusing.subject, [update(id, { qty: 1 })]);
    await expect(engine.previewUndo(manager.actor, operationId)).rejects.toMatchObject({
      code: "undo_refused",
      params: { reason: "test.undoRefused" },
    });

    const [invoice] = (await plain.seed([{ name: "Factura" }])) as [string];
    const edited = await change(manager, plain.subject, [update(invoice, { qty: 7 })]);
    await systemUpdate(plain.table, invoice, { locked: true }); // issued meanwhile
    await expect(engine.previewUndo(manager.actor, edited)).rejects.toMatchObject({
      code: "undo_refused",
      params: { reason: "test.locked" },
    });
  });

  it("lists records changed after the operation in the same fields as an overwrite warning", async () => {
    const [a, b] = (await plain.seed([{ name: "W1" }, { name: "W2" }])) as [string, string];
    const operationId = await change(manager, plain.subject, [
      update(a, { qty: 1 }),
      update(b, { qty: 1 }),
    ]);
    await records.save(sales.actor, plain.subject, { id: a, values: { qty: 5 } }); // same field
    await records.save(sales.actor, plain.subject, { id: b, values: { note: "otra" } }); // other field

    const preview = await engine.previewUndo(manager.actor, operationId);
    expect(preview.overwrites).toEqual([
      {
        subject: plain.subject,
        recordId: a,
        title: "W1",
        fields: ["qty"],
        operationIds: [expect.any(String)],
      },
    ]);
    // Undo overwrites the later change (3.6).
    await engine.apply(manager.actor, preview.token as string, preview.count);
    expect((await plain.rows([a, b])).map((row) => [row.qty, row.note])).toEqual([
      [0, null],
      [0, "otra"],
    ]);
  });

  it("undoes an operation once, and never an undo", async () => {
    const [id] = (await plain.seed([{ name: "Una vez" }])) as [string];
    const operationId = await change(manager, plain.subject, [update(id, { qty: 3 })]);
    const first = await engine.previewUndo(manager.actor, operationId);
    const second = await engine.previewUndo(manager.actor, operationId);
    const { operationId: undoId } = await engine.apply(
      manager.actor,
      first.token as string,
      first.count,
    );

    await expect(
      engine.apply(manager.actor, second.token as string, second.count),
    ).rejects.toMatchObject({
      code: "already_undone",
    });
    await expect(engine.previewUndo(manager.actor, operationId)).rejects.toMatchObject({
      code: "already_undone",
    });
    await expect(engine.previewUndo(manager.actor, undoId)).rejects.toMatchObject({
      code: "undo_of_undo",
    });
  });

  it("undoes the applied batches of a partial operation", async () => {
    const ids = (await plain.seed(
      ["Q1", "Q2", "Q3"].map((name) => ({ name, qty: 1 })),
    )) as string[];
    const preview = await engine.preview(manager.actor, {
      subject: plain.subject,
      items: ids.map((id) => update(id, { qty: 9 })),
    });
    failUpdates.add(ids[2] as string);
    const partial = await engine
      .apply(manager.actor, preview.token as string, 3)
      .finally(() => failUpdates.clear());
    expect(partial).toMatchObject({ status: "partial", applied: 2 });

    const { preview: undoPreview, result } = await undo(manager, partial.operationId);
    expect(undoPreview.count).toBe(2);
    expect(result.status).toBe("applied");
    expect((await plain.rows(ids)).map((row) => row.qty)).toEqual([1, 1, 1]);
  });

  it("needs the `undo` capability and write on the model; others cannot even see the operation", async () => {
    const [id] = (await plain.seed([{ name: "Permisos" }])) as [string];
    const operationId = await change(manager, plain.subject, [update(id, { qty: 2 })]);

    // readonly: write on the model, no `undo`.
    await expect(engine.previewUndo(readonly.actor, operationId)).rejects.toBeInstanceOf(
      PermissionError,
    );
    // warehouse: `undo` but no access to the model → the operation does not exist for them.
    await expect(engine.previewUndo(outsider.actor, operationId)).rejects.toMatchObject({
      code: "operation_not_found",
    });
    await expect(engine.previewUndo(manager.actor, "nope")).rejects.toMatchObject({
      code: "operation_not_found",
    });
    // A colleague with rights may undo it.
    const { result } = await undo(sales, operationId);
    expect(result.status).toBe("applied");
    const [operation] =
      await sql()`select user_id from app.core_operations where id = ${result.operationId}`;
    expect(operation).toEqual({ user_id: sales.userId });
  });

  it("refuses to undo an operation that is not finished", async () => {
    const [id] = (await plain.seed([{ name: "Fallida" }])) as [string];
    const preview = await engine.preview(manager.actor, {
      subject: plain.subject,
      items: [update(id, { qty: 5 })],
    });
    failUpdates.add(id);
    const failed = await engine
      .apply(manager.actor, preview.token as string, 1)
      .finally(() => failUpdates.clear());
    await expect(engine.previewUndo(manager.actor, failed.operationId)).rejects.toMatchObject({
      code: "not_undoable",
    });
  });

  it("never restores onto a record deleted since: soft delete excluded, hard delete refused", async () => {
    const [kept, soft, hard] = (await plain.seed([
      { name: "Queda" },
      { name: "Borrado suave" },
      { name: "Borrado duro" },
    ])) as [string, string, string];
    const operationId = await change(manager, plain.subject, [
      update(kept, { qty: 4 }),
      update(soft, { qty: 4 }),
    ]);
    await systemUpdate(plain.table, soft, { deleted_at: new Date().toISOString() });
    const preview = await engine.previewUndo(manager.actor, operationId);
    expect(preview.items.map((item) => item.id)).toEqual([kept]);
    expect(preview.excluded).toEqual([
      expect.objectContaining({
        id: soft,
        reason: "deleted",
        messageKey: "changes.excluded.deleted",
      }),
    ]);
    await engine.apply(manager.actor, preview.token as string, preview.count);
    expect((await plain.rows([soft]))[0]).toMatchObject({ qty: 4 });

    const withHard = await change(manager, plain.subject, [update(hard, { qty: 6 })]);
    await sql().begin(async (tx) => {
      await tx`select set_config('app.actor_type', 'system', true)`;
      await tx`delete from ${tx(plain.table)} where id = ${hard}`;
    });
    await expect(engine.previewUndo(manager.actor, withHard)).rejects.toMatchObject({
      code: "undo_refused",
      params: { reason: "changes.undo.recordMissing" },
    });
    const [operation] = await sql()`select status from app.core_operations where id = ${withHard}`;
    expect(operation).toEqual({ status: "applied" });
  });

  it("closes an undo silent for 15 minutes when the undo is retried, never a live one", async () => {
    const [id] = (await plain.seed([{ name: "Atascada", qty: 1 }])) as [string];
    const operationId = await change(manager, plain.subject, [update(id, { qty: 2 })]);
    const startUndo = (startedMinutesAgo: number, heartbeatMinutesAgo: number) =>
      sql()<{ id: string }[]>`
        insert into app.core_operations
          (kind, subject, status, actor_type, user_id, undo_of, created_at, heartbeat_at)
        values ('undo', ${plain.subject}, 'applying', 'human', ${manager.userId}, ${operationId},
          now() - make_interval(mins => ${startedMinutesAgo}),
          now() - make_interval(mins => ${heartbeatMinutesAgo}))
        returning id
      `;
    const expectBlocked = async () => {
      const blocked = await engine.previewUndo(manager.actor, operationId);
      await expect(
        engine.apply(manager.actor, blocked.token as string, blocked.count),
      ).rejects.toMatchObject({ code: "already_undone" });
    };

    // A run that started a minute ago, and a long run started 40 minutes ago whose last batch
    // renewed its heartbeat a minute ago: both are alive and keep the undo.
    for (const [started, heartbeat] of [
      [1, 1],
      [40, 1],
    ] as const) {
      const [live] = await startUndo(started, heartbeat);
      await expectBlocked();
      const [still] = await sql()`
        select status from app.core_operations where id = ${live?.id as string}
      `;
      expect(still).toEqual({ status: "applying" });
      await sql()`
        update app.core_operations set status = 'failed' where id = ${live?.id as string}
      `;
    }

    // One that died 20 minutes ago is closed as failed, and the undo goes through.
    const [stale] = await startUndo(20, 20);
    const { result } = await undo(manager, operationId);
    expect(result.status).toBe("applied");
    expect((await plain.rows([id]))[0]?.qty).toBe(1);
    const [closed] = await sql()`
      select status, record_count from app.core_operations where id = ${stale?.id as string}
    `;
    expect(closed).toEqual({ status: "failed", record_count: 0 });
  });

  it("closes an undo that found nothing left to undo as failed, with a typed refusal", async () => {
    const [id] = (await plain.seed([{ name: "Ya igual", qty: 1 }])) as [string];
    const operationId = await change(manager, plain.subject, [update(id, { qty: 9 })]);
    const preview = await engine.previewUndo(manager.actor, operationId);
    expect(preview.count).toBe(1);
    await systemUpdate(plain.table, id, { qty: 1 }); // someone put it back meanwhile

    const error = await engine
      .apply(manager.actor, preview.token as string, 1)
      .catch((reason: unknown) => reason);
    expect(error).toMatchObject({
      code: "stale",
      messageKey: "errors.changes.stale",
      params: { reason: "changes.undo.nothingLeft" },
    });
    const operations = await sql()`
      select kind, status, record_count from app.core_operations
      where id = ${operationId} or undo_of = ${operationId}
      order by created_at
    `;
    expect(operations).toEqual([
      { kind: "save", status: "applied", record_count: 1 },
      { kind: "undo", status: "failed", record_count: 0 },
    ]);
    // Nothing is left applying, and there is nothing left to undo.
    const again = await engine.previewUndo(manager.actor, operationId);
    expect(again).toMatchObject({ count: 0, token: null });
  });

  it("closes a partial undo whose applied batch restored nothing as failed too", async () => {
    const ids = (await plain.seed(
      ["N1", "N2", "N3"].map((name) => ({ name, qty: 1 })),
    )) as string[];
    const operationId = await change(
      manager,
      plain.subject,
      ids.map((id) => update(id, { qty: 7 })),
    );
    const preview = await engine.previewUndo(manager.actor, operationId);
    expect(preview.count).toBe(3);
    // Undo runs last record first: batch 1 = N3, N2 (already back to 1), batch 2 = N1 (fails).
    await systemUpdate(plain.table, ids[2] as string, { qty: 1 });
    await systemUpdate(plain.table, ids[1] as string, { qty: 1 });
    failUpdates.add(ids[0] as string);
    const error = await engine
      .apply(manager.actor, preview.token as string, 3)
      .catch((reason: unknown) => reason)
      .finally(() => failUpdates.clear());
    expect(error).toMatchObject({ code: "stale", params: { reason: "changes.undo.nothingLeft" } });
    const [undoOperation] = await sql()`
      select status, record_count from app.core_operations where undo_of = ${operationId}
    `;
    expect(undoOperation).toEqual({ status: "failed", record_count: 0 });
    const [target] = await sql()`select status from app.core_operations where id = ${operationId}`;
    expect(target).toEqual({ status: "applied" });
  });
});
