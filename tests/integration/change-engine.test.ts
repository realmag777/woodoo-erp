import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createChangeEngine, ChangeError, type ChangeEngine } from "@/core/changes";
import { closeDb, type Actor } from "@/core/db";
import { createHooks, type Hooks } from "@/core/hooks";
import { PermissionError } from "@/core/permissions";
import { createAdapterRegistry, createPostgresOutbox } from "@/core/records";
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
  insertKey,
  skipDb,
  type TestUser,
} from "@/tests/helpers/db";

// The change-set engine (DIRECTRICES 6.3, 13): preview → token + exact count → apply in batches.

describe.skipIf(skipDb)("change-set engine", () => {
  let model: FixtureModel;
  let hooks: Hooks;
  let engine: ChangeEngine;
  let manager: TestUser;
  let sales: TestUser;
  let readonly: TestUser;
  let admin: TestUser;
  const failUpdates = new Set<string>();
  const sql = () => fixtureDb();

  const operationsOf = (userId: string) =>
    sql()<{ id: string }[]>`select id from app.core_operations where user_id = ${userId}`;

  const update = (id: string, patch: Record<string, unknown>) => ({
    op: "update" as const,
    id,
    patch,
  });

  beforeAll(async () => {
    model = await createFixtureModel();
    hooks = createHooks({ outbox: createPostgresOutbox() });
    hooks.addFilter("changes.preview.side_effects", (effects, target) =>
      target.subject === model.subject
        ? [...effects, { messageKey: "test.effect", params: { count: target.items.length } }]
        : effects,
    );
    engine = createChangeEngine({
      adapters: createAdapterRegistry([fixtureAdapter(model.subject, { failUpdates })]),
      hooks,
      batchSize: 2,
    });
    [manager, sales, readonly, admin] = await Promise.all([
      createTestUser("manager"),
      createTestUser("sales"),
      createTestUser("readonly"),
      createTestUser("admin"),
    ]);
  });

  afterAll(async () => {
    await model.drop();
    await deleteTestUsers([manager, sales, readonly, admin]);
    await deleteSubjects([model.subject]);
    await closeFixtureDb();
    await closeDb();
  });

  it("previews before → after with the exact count, excluding what cannot apply, and writes nothing else", async () => {
    const [a, b, invalid, same, locked] = (await model.seed([
      { name: "A", qty: 1 },
      { name: "B", qty: 2 },
      { name: "C", qty: 3 },
      { name: "D", qty: 4 },
      { name: "E", qty: 5, locked: true },
    ])) as [string, string, string, string, string];
    const operations = (await operationsOf(manager.userId)).length;

    const preview = await engine.preview(manager.actor, {
      subject: model.subject,
      items: [
        update(a, { qty: 10 }),
        { op: "update", id: b, patch: { qty: 20 }, expected: { qty: 99 } },
        update(invalid, { qty: -1 }),
        update(same, { qty: 4 }),
        update(locked, { qty: 50 }),
        update("00000000-0000-4000-8000-00000000dead", { qty: 1 }),
        { op: "create", values: { name: "Nuevo", qty: 7 } },
      ],
    });

    expect(preview.count).toBe(3);
    expect(preview.token).toMatch(/^wdc_/);
    expect(preview.expiresAt?.getTime()).toBeGreaterThan(Date.now() + 14 * 60_000);
    expect(preview.items).toEqual([
      expect.objectContaining({
        index: 0,
        id: a,
        op: "update",
        title: "A",
        changes: [{ field: "qty", before: 1, after: 10 }],
      }),
      expect.objectContaining({ index: 1, id: b, changedSinceLoaded: true }),
      expect.objectContaining({ index: 6, id: null, op: "create" }),
    ]);
    expect(preview.excluded.map((item) => [item.index, item.reason, item.messageKey])).toEqual([
      [2, "invalid", "changes.excluded.invalid"],
      [3, "no_change", "changes.excluded.noChange"],
      [4, "locked", "changes.excluded.locked"],
      [5, "not_found", "changes.excluded.notFound"],
    ]);
    expect(preview.excluded[0]?.issues).toEqual([
      { field: "qty", messageKey: "validation.invalid" },
    ]);
    expect(preview.sideEffects).toEqual([{ messageKey: "test.effect", params: { count: 3 } }]);
    // Nothing written: no operation, values unchanged.
    expect(await operationsOf(manager.userId)).toHaveLength(operations);
    expect((await model.rows([a]))[0]?.qty).toBe(1);

    const result = await engine.apply(manager.actor, preview.token as string, preview.count);
    expect(result).toMatchObject({
      status: "applied",
      applied: preview.count,
      batches: 2,
      failed: [],
      notAttempted: 0,
    });
    expect((await model.rows([a, b])).map((row) => row.qty)).toEqual([10, 20]);
    const [operation] = await sql()`
      select kind, status, record_count, subject from app.core_operations where id = ${result.operationId}
    `;
    expect(operation).toEqual({
      kind: "bulk",
      status: "applied",
      record_count: 3,
      subject: model.subject,
    });
    const audit =
      await sql()`select action from app.core_audit_log where operation_id = ${result.operationId}`;
    expect(audit).toHaveLength(3);
    const events =
      await sql()`select 1 from app.core_event_outbox where operation_id = ${result.operationId}`;
    expect(events).toHaveLength(3);
  });

  it("refuses a wrong count, and the token still works with the right one", async () => {
    const [id] = (await model.seed([{ name: "Cuenta" }])) as [string];
    const preview = await engine.preview(manager.actor, {
      subject: model.subject,
      items: [update(id, { qty: 8 })],
    });
    for (const wrong of [0, 2, 1.5, Number.NaN]) {
      await expect(
        engine.apply(manager.actor, preview.token as string, wrong),
      ).rejects.toMatchObject({
        code: "count_mismatch",
      });
    }
    expect((await model.rows([id]))[0]?.qty).toBe(0);
    await expect(engine.apply(manager.actor, preview.token as string, 1)).resolves.toMatchObject({
      applied: 1,
    });
  });

  it("refuses a reused, expired, unknown or malformed token", async () => {
    const [id] = (await model.seed([{ name: "Ficha" }])) as [string];
    const preview = await engine.preview(manager.actor, {
      subject: model.subject,
      items: [update(id, { qty: 1 })],
    });
    await engine.apply(manager.actor, preview.token as string, 1);
    await expect(engine.apply(manager.actor, preview.token as string, 1)).rejects.toMatchObject({
      code: "confirmation_used",
    });

    const late = await engine.preview(manager.actor, {
      subject: model.subject,
      items: [update(id, { qty: 2 })],
    });
    await sql()`update app.core_previews set expires_at = now() - interval '1 second' where id = ${late.previewId}`;
    await expect(engine.apply(manager.actor, late.token as string, 1)).rejects.toMatchObject({
      code: "confirmation_expired",
    });

    const unknown = `wdc_${"A".repeat(43)}`;
    await expect(engine.apply(manager.actor, unknown, 1)).rejects.toMatchObject({
      code: "confirmation_invalid",
    });
    await expect(engine.apply(manager.actor, "not a token", 1)).rejects.toBeInstanceOf(ChangeError);
  });

  it("refuses a tampered stored change set", async () => {
    const [id] = (await model.seed([{ name: "Manipulada" }])) as [string];
    const preview = await engine.preview(manager.actor, {
      subject: model.subject,
      items: [update(id, { qty: 3 })],
    });
    await sql()`
      update app.core_previews
      set change_set = jsonb_set(change_set, '{items,0,patch,qty}', '999')
      where id = ${preview.previewId}
    `;
    await expect(engine.apply(manager.actor, preview.token as string, 1)).rejects.toMatchObject({
      code: "confirmation_invalid",
    });
    expect((await model.rows([id]))[0]?.qty).toBe(0);
  });

  it("refuses the token of another user and of the same user through another key (IDOR)", async () => {
    const [id] = (await model.seed([{ name: "Ajena" }])) as [string];
    const preview = await engine.preview(manager.actor, {
      subject: model.subject,
      items: [update(id, { qty: 4 })],
    });
    await expect(engine.apply(admin.actor, preview.token as string, 1)).rejects.toMatchObject({
      code: "confirmation_invalid",
    });

    const keyId = await insertKey(manager, "mcp", { models: { [model.subject]: "write" } });
    const agent: Actor = { kind: "agent", userId: manager.userId, keyId, keyName: "Claude" };
    await expect(engine.apply(agent, preview.token as string, 1)).rejects.toMatchObject({
      code: "confirmation_invalid",
    });

    // An agent's own preview is its own: the person behind the key cannot apply it either.
    const fromAgent = await engine.preview(agent, {
      subject: model.subject,
      items: [update(id, { qty: 5 })],
    });
    await expect(engine.apply(manager.actor, fromAgent.token as string, 1)).rejects.toMatchObject({
      code: "confirmation_invalid",
    });
    await expect(engine.apply(agent, fromAgent.token as string, 1)).resolves.toMatchObject({
      applied: 1,
    });
    const [operation] = await sql()`
      select actor_type, key_name from app.core_operations where user_id = ${manager.userId} and key_id = ${keyId}
    `;
    expect(operation).toEqual({ actor_type: "agent", key_name: "Claude" });
    expect((await model.rows([id]))[0]?.qty).toBe(5);
  });

  it("asks to preview again when a record was deleted or locked since the preview, and spends the token", async () => {
    const [kept, gone] = (await model.seed([{ name: "Sigue" }, { name: "Se va" }])) as [
      string,
      string,
    ];
    const preview = await engine.preview(manager.actor, {
      subject: model.subject,
      items: [update(kept, { qty: 1 }), update(gone, { qty: 1 })],
    });
    await systemUpdate(model.table, gone, { deleted_at: new Date().toISOString() });

    await expect(engine.apply(manager.actor, preview.token as string, 2)).rejects.toMatchObject({
      code: "stale",
      params: { records: [gone] },
    });
    expect((await model.rows([kept]))[0]?.qty).toBe(0);
    await expect(engine.apply(manager.actor, preview.token as string, 2)).rejects.toMatchObject({
      code: "confirmation_used",
    });

    const again = await engine.preview(manager.actor, {
      subject: model.subject,
      items: [update(kept, { qty: 2 })],
    });
    await systemUpdate(model.table, kept, { locked: true });
    await expect(engine.apply(manager.actor, again.token as string, 1)).rejects.toMatchObject({
      code: "stale",
    });
  });

  it("applies over a change made since the preview, with the current before-values", async () => {
    const [id] = (await model.seed([{ name: "Cambiante", qty: 1 }])) as [string];
    const preview = await engine.preview(manager.actor, {
      subject: model.subject,
      items: [update(id, { qty: 9 })],
    });
    await systemUpdate(model.table, id, { qty: 5 });

    const result = await engine.apply(manager.actor, preview.token as string, 1);
    expect(result).toMatchObject({ applied: 1, changedSincePreview: [id] });
    const [entry] = await sql()<{ before: { qty: number }; after: { qty: number } }[]>`
      select before, after from app.core_audit_log where operation_id = ${result.operationId}
    `;
    expect([entry?.before.qty, entry?.after.qty]).toEqual([5, 9]);
  });

  it("refuses a change set marked unchangedOnly over a change made since the preview", async () => {
    const [id] = (await model.seed([{ name: "Intacto", qty: 1 }])) as [string];
    const preview = await engine.preview(manager.actor, {
      subject: model.subject,
      unchangedOnly: true,
      items: [update(id, { qty: 9 })],
    });
    await systemUpdate(model.table, id, { qty: 5 });
    await expect(engine.apply(manager.actor, preview.token as string, 1)).rejects.toMatchObject({
      code: "stale",
      params: { records: [id] },
    });
    expect((await model.rows([id]))[0]?.qty).toBe(5);
    // The token is spent; a new preview of the same change applies.
    await expect(engine.apply(manager.actor, preview.token as string, 1)).rejects.toMatchObject({
      code: "confirmation_used",
    });
    const again = await engine.preview(manager.actor, {
      subject: model.subject,
      unchangedOnly: true,
      items: [update(id, { qty: 9 })],
    });
    expect(await engine.apply(manager.actor, again.token as string, 1)).toMatchObject({
      applied: 1,
    });
  });

  it("stops at a failed batch: status partial with a report, earlier batches kept", async () => {
    const ids = (await model.seed(
      ["P1", "P2", "P3", "P4", "P5"].map((name) => ({ name, qty: 1 })),
    )) as string[];
    const preview = await engine.preview(manager.actor, {
      subject: model.subject,
      items: ids.map((id) => update(id, { qty: 2 })),
    });
    failUpdates.add(ids[2] as string);
    const result = await engine
      .apply(manager.actor, preview.token as string, 5)
      .finally(() => failUpdates.clear());

    expect(result).toMatchObject({ status: "partial", applied: 2, batches: 2, notAttempted: 1 });
    expect(result.failed.map((item) => [item.index, item.id, item.reason])).toEqual([
      [2, ids[2], "changes.apply.batchFailed"],
      [3, ids[3], "changes.apply.batchFailed"],
    ]);
    expect((await model.rows(ids)).map((row) => row.qty)).toEqual([2, 2, 1, 1, 1]);
    const [operation] = await sql()`
      select status, record_count, result from app.core_operations where id = ${result.operationId}
    `;
    expect(operation).toMatchObject({
      status: "partial",
      record_count: 2,
      result: { notAttempted: 1 },
    });
  });

  it("marks a run whose first batch fails as failed", async () => {
    const ids = (await model.seed([{ name: "F1" }, { name: "F2" }])) as string[];
    const preview = await engine.preview(manager.actor, {
      subject: model.subject,
      items: ids.map((id) => update(id, { qty: 3 })),
    });
    failUpdates.add(ids[0] as string);
    const result = await engine
      .apply(manager.actor, preview.token as string, 2)
      .finally(() => failUpdates.clear());
    expect(result).toMatchObject({ status: "failed", applied: 0, notAttempted: 0 });
    const [operation] =
      await sql()`select status, applied_at from app.core_operations where id = ${result.operationId}`;
    expect(operation).toEqual({ status: "failed", applied_at: null });
  });

  it("creates and soft-deletes through a change set", async () => {
    const [doomed] = (await model.seed([{ name: "Adiós" }])) as [string];
    const preview = await engine.preview(admin.actor, {
      subject: model.subject,
      items: [
        { op: "create", values: { name: "Hola", qty: 1 } },
        { op: "delete", id: doomed },
      ],
    });
    const result = await engine.apply(admin.actor, preview.token as string, 2);
    expect(result.written.map((item) => item.action)).toEqual(["create", "delete"]);
    expect((await model.rows([doomed]))[0]?.deleted_at).not.toBeNull();
  });

  it("needs write (delete for deletes) on the model and `bulk` for more than one record", async () => {
    const ids = (await model.seed([{ name: "S1" }, { name: "S2" }])) as string[];
    // Sales: write on the model, no `bulk`.
    await expect(
      engine.preview(sales.actor, {
        subject: model.subject,
        items: ids.map((id) => update(id, { qty: 1 })),
      }),
    ).rejects.toMatchObject({ code: "forbidden", params: { subject: "bulk" } });
    const single = await engine.preview(sales.actor, {
      subject: model.subject,
      items: [update(ids[0] as string, { qty: 1 })],
    });
    expect(single.count).toBe(1);
    await expect(
      engine.preview(manager.actor, {
        subject: model.subject,
        items: [{ op: "delete", id: ids[0] as string }],
      }),
    ).rejects.toMatchObject({ code: "forbidden" });
    await expect(
      engine.preview(readonly.actor, {
        subject: model.subject,
        items: [update(ids[0] as string, { qty: 1 })],
      }),
    ).rejects.toBeInstanceOf(PermissionError);
  });

  it("rechecks rights at apply time", async () => {
    const [id] = (await model.seed([{ name: "Derechos" }])) as [string];
    const keyId = await insertKey(manager, "rest", { models: { [model.subject]: "write" } });
    const integration: Actor = {
      kind: "integration",
      userId: manager.userId,
      keyId,
      keyName: "ERP",
    };
    const preview = await engine.preview(integration, {
      subject: model.subject,
      items: [update(id, { qty: 6 })],
    });
    await sql()`update app.core_access_keys set revoked_at = now() where id = ${keyId}`;
    await expect(engine.apply(integration, preview.token as string, 1)).rejects.toBeInstanceOf(
      PermissionError,
    );
    expect((await model.rows([id]))[0]?.qty).toBe(0);
  });

  it("returns no token when nothing would change, and refuses an invalid change set", async () => {
    const [id] = (await model.seed([{ name: "Nada", qty: 1 }])) as [string];
    const preview = await engine.preview(manager.actor, {
      subject: model.subject,
      items: [update(id, { qty: 1 })],
    });
    expect(preview).toMatchObject({ token: null, count: 0, previewId: null, expiresAt: null });

    for (const bad of [
      { subject: model.subject, items: [] },
      { subject: model.subject, items: [update(id, { qty: 1 }), update(id, { qty: 2 })] },
      { subject: model.subject, kind: "undo", items: [update(id, { qty: 2 })] },
      { subject: "Bad Subject", items: [update(id, { qty: 2 })] },
    ]) {
      await expect(engine.preview(manager.actor, bad)).rejects.toMatchObject({
        code: "invalid_change_set",
      });
    }
    await expect(
      engine.preview(manager.actor, { subject: "no_such_model", items: [update(id, { qty: 2 })] }),
    ).rejects.toMatchObject({ code: "unknown_subject" });
  });

  it("accepts only registered operation kinds, so history labels cannot be invented", async () => {
    const [id] = (await model.seed([{ name: "Etiqueta" }])) as [string];
    await expect(
      engine.preview(manager.actor, {
        subject: model.subject,
        kind: "made_up",
        items: [update(id, { qty: 2 })],
      }),
    ).rejects.toMatchObject({ code: "invalid_change_set", params: { issues: ["kind"] } });
    // Other kinds come only from their own path: undo from previewUndo, custom_field from the
    // custom field service (it carries the custom_fields capability instead of bulk), a module's
    // own kind (registered, and allowed to write serviceOnly fields) from previewPlan.
    for (const reserved of ["undo", "custom_field", "sales_confirm", "inventory_adjust"]) {
      await expect(
        engine.preview(manager.actor, {
          subject: model.subject,
          kind: reserved,
          items: [update(id, { qty: 2 })],
        }),
      ).rejects.toMatchObject({ code: "invalid_change_set" });
    }
    const named = await engine.preview(manager.actor, {
      subject: model.subject,
      kind: "bulk",
      items: [update(id, { qty: 2 })],
    });
    const result = await engine.apply(manager.actor, named.token as string, 1);
    const [operation] =
      await sql()`select kind from app.core_operations where id = ${result.operationId}`;
    expect(operation).toEqual({ kind: "bulk" });
  });
});
