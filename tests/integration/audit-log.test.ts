import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { closeDb, withActor, type Actor, type Tx } from "@/core/db";
import { setLocal } from "@/core/db/actor";
import { beginOperation, finishOperation } from "@/core/records";
import {
  createFixtureModel,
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

// Audit by database triggers (DIRECTRICES 3.3, 3.4, 3.6): one append-only entry per changed
// record with the actor context of the transaction; no audited write outside an operation.

const refused = { code: "42501" };

interface AuditRow {
  operation_id: string | null;
  subject: string;
  record_id: string;
  action: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  changed_fields: string[];
  actor_type: string;
  user_id: string | null;
  key_id: string | null;
  key_name: string | null;
}

describe.skipIf(skipDb)("audit log triggers", () => {
  let model: FixtureModel;
  let admin: TestUser;
  let manager: TestUser;
  const sql = () => fixtureDb();

  const auditOf = (recordId: string) =>
    sql()<AuditRow[]>`
      select operation_id, subject, record_id, action, before, after, changed_fields, actor_type,
        user_id, key_id, key_name
      from app.core_audit_log where record_id = ${recordId} order by id
    `;

  /** Runs `fn` as `actor` inside a fresh operation of kind `save`. */
  const inOperation = <T>(actor: Actor, fn: (tx: Tx, operationId: string) => Promise<T>) =>
    withActor(actor, async (tx) => {
      const operationId = await beginOperation(tx, {
        kind: "save",
        subject: model.subject,
        summary: { key: "operations.summary.updated" },
      });
      const result = await fn(tx, operationId);
      await finishOperation(tx, operationId, "applied");
      return { result, operationId };
    });

  const insertAs = (actor: Actor, name: string) =>
    inOperation(actor, async (tx) => {
      const [row] = await tx<{ id: string }[]>`
        insert into ${tx(model.table)} (name, qty) values (${name}, 3) returning id
      `;
      return (row as { id: string }).id;
    });

  beforeAll(async () => {
    model = await createFixtureModel();
    admin = await createTestUser("admin");
    manager = await createTestUser("manager");
  });

  afterAll(async () => {
    await model.drop();
    await deleteTestUsers([admin, manager]);
    await deleteSubjects([model.subject]);
    await closeFixtureDb();
    await closeDb();
  });

  it("writes one entry per insert, update and delete with before, after and changed fields", async () => {
    const { result: id, operationId: created } = await insertAs(manager.actor, "Taza");
    const { operationId: updated } = await inOperation(
      manager.actor,
      (tx) =>
        tx`update ${tx(model.table)} set name = 'Taza azul', updated_at = now() where id = ${id}`,
    );
    const { operationId: deleted } = await inOperation(
      admin.actor,
      (tx) => tx`delete from ${tx(model.table)} where id = ${id}`,
    );

    const entries = await auditOf(id);
    expect(entries.map((entry) => [entry.action, entry.operation_id])).toEqual([
      ["insert", created],
      ["update", updated],
      ["delete", deleted],
    ]);
    const [insert, update, remove] = [...entries] as [AuditRow, AuditRow, AuditRow];
    expect(insert).toMatchObject({
      subject: model.subject,
      actor_type: "human",
      user_id: manager.userId,
      key_id: null,
      key_name: null,
      before: null,
    });
    expect(insert.after).toMatchObject({ id, name: "Taza", qty: 3, created_by: manager.userId });
    expect(insert.changed_fields).toEqual(["custom", "id", "locked", "name", "qty"]);
    expect(update.before).toMatchObject({ name: "Taza" });
    expect(update.after).toMatchObject({ name: "Taza azul", updated_by: manager.userId });
    // updated_at / updated_by change on every write and are not "changes".
    expect(update.changed_fields).toEqual(["name"]);
    expect(remove).toMatchObject({ action: "delete", after: null, user_id: admin.userId });
    expect(remove.before).toMatchObject({ name: "Taza azul" });
  });

  it.each([
    ["agent", "mcp"],
    ["integration", "rest"],
  ] as const)("records an %s with its key id and key name", async (kind, type) => {
    const keyId = await insertKey(manager, type, { models: { [model.subject]: "write" } });
    const actor: Actor = { kind, userId: manager.userId, keyId, keyName: "Claude Desktop" };
    const { result: id, operationId } = await insertAs(actor, `Clave ${kind}`);

    const [entry] = await auditOf(id);
    expect(entry).toMatchObject({
      operation_id: operationId,
      actor_type: kind,
      user_id: manager.userId,
      key_id: keyId,
      key_name: "Claude Desktop",
    });
    const [operation] = await sql()`
      select actor_type, user_id, key_id, key_name from app.core_operations where id = ${operationId}
    `;
    expect(operation).toEqual({
      actor_type: kind,
      user_id: manager.userId,
      key_id: keyId,
      key_name: "Claude Desktop",
    });
  });

  it("records a system job without an operation", async () => {
    const [id] = await model.seed([{ name: "Semilla" }]);
    const [entry] = await auditOf(id as string);
    expect(entry).toMatchObject({
      action: "insert",
      actor_type: "system",
      operation_id: null,
      user_id: null,
    });
  });

  it("writes nothing for an update that changes nothing", async () => {
    const { result: id } = await insertAs(manager.actor, "Igual");
    await inOperation(
      manager.actor,
      (tx) => tx`update ${tx(model.table)} set name = name where id = ${id}`,
    );
    expect((await auditOf(id)).map((entry) => entry.action)).toEqual(["insert"]);
  });

  it("refuses a write of a person outside an operation and keeps nothing", async () => {
    await expect(
      withActor(manager.actor, (tx) => tx`insert into ${tx(model.table)} (name) values ('Suelto')`),
    ).rejects.toMatchObject(refused);
    expect(await sql()`select 1 from ${sql()(model.table)} where name = 'Suelto'`).toHaveLength(0);
  });

  it("refuses a write attached to another user's operation or to a finished one", async () => {
    const opened = await withActor(admin.actor, (tx) =>
      beginOperation(tx, {
        kind: "save",
        subject: model.subject,
        summary: { key: "operations.summary.updated" },
      }),
    );
    // Forged setting: the admin's operation id in the manager's transaction.
    await expect(
      withActor(manager.actor, async (tx) => {
        await setLocal(tx, { "app.operation_id": opened });
        await tx`insert into ${tx(model.table)} (name) values ('Ajena')`;
      }),
    ).rejects.toMatchObject(refused);
    await expect(
      withActor(manager.actor, (tx) => tx`select app.operation_resume(${opened})`),
    ).rejects.toMatchObject(refused);

    const { operationId: finished } = await insertAs(manager.actor, "Cerrada");
    await expect(
      withActor(manager.actor, async (tx) => {
        await setLocal(tx, { "app.operation_id": finished });
        await tx`insert into ${tx(model.table)} (name) values ('Tarde')`;
      }),
    ).rejects.toMatchObject(refused);
  });

  it("refuses an audited write without any actor context", async () => {
    await expect(
      sql()`insert into ${sql()(model.table)} (name) values ('Sin actor')`,
    ).rejects.toMatchObject(refused);
  });

  it("never lets anyone change or remove an audit entry", async () => {
    const { result: id } = await insertAs(manager.actor, "Inmutable");
    for (const actor of [admin.actor, manager.actor]) {
      await expect(
        withActor(
          actor,
          (tx) => tx`update app.core_audit_log set action = 'update' where record_id = ${id}`,
        ),
      ).rejects.toMatchObject(refused);
      await expect(
        withActor(actor, (tx) => tx`delete from app.core_audit_log where record_id = ${id}`),
      ).rejects.toMatchObject(refused);
      await expect(
        withActor(
          actor,
          (tx) =>
            tx`insert into app.core_audit_log (subject, table_name, record_id, action, actor_type, operation_id) values ('x', 'x', ${id}, 'insert', 'system', null)`,
        ),
      ).rejects.toMatchObject(refused);
    }
    // Not even the table owner.
    await expect(
      sql()`update app.core_audit_log set action = 'update' where record_id = ${id}`,
    ).rejects.toMatchObject(refused);
    await expect(
      sql()`delete from app.core_audit_log where record_id = ${id}`,
    ).rejects.toMatchObject(refused);
    await expect(sql()`truncate app.core_audit_log`).rejects.toMatchObject(refused);
    expect(await auditOf(id)).toHaveLength(1);
  });

  it("sets housekeeping columns from the actor and ignores forged values", async () => {
    const forgedTime = new Date("2000-01-01T00:00:00Z");
    const { result: id } = await inOperation(manager.actor, async (tx) => {
      const [row] = await tx<{ id: string }[]>`
        insert into ${tx(model.table)} (name, created_at, created_by, updated_at, updated_by)
        values ('Forjada', ${forgedTime}, ${admin.userId}, ${forgedTime}, ${admin.userId})
        returning id
      `;
      return (row as { id: string }).id;
    });
    await inOperation(
      admin.actor,
      (tx) =>
        tx`update ${tx(model.table)} set note = 'x', created_by = ${admin.userId}, created_at = ${forgedTime} where id = ${id}`,
    );
    const [row] = await sql()<
      { created_at: Date; created_by: string; updated_at: Date; updated_by: string }[]
    >`
      select created_at, created_by, updated_at, updated_by from ${sql()(model.table)} where id = ${id}
    `;
    expect(row?.created_by).toBe(manager.userId);
    expect(row?.updated_by).toBe(admin.userId);
    expect(row?.created_at.getTime()).toBeGreaterThan(forgedTime.getTime());
    expect(row?.updated_at.getTime()).toBeGreaterThanOrEqual(row?.created_at.getTime() ?? 0);
  });

  it("keeps system writes' housekeeping columns honest too", async () => {
    const [id] = await model.seed([{ name: "Sistema" }]);
    await systemUpdate(model.table, id as string, { created_by: admin.userId, note: "y" });
    const [row] =
      await sql()`select created_by, updated_by from ${sql()(model.table)} where id = ${id as string}`;
    expect(row).toEqual({ created_by: null, updated_by: null });
  });

  it("keeps operations read-only for users and their history fixed", async () => {
    const { operationId } = await insertAs(manager.actor, "Historia");
    await expect(
      withActor(
        manager.actor,
        (tx) => tx`update app.core_operations set status = 'undone' where id = ${operationId}`,
      ),
    ).rejects.toMatchObject(refused);
    await expect(
      withActor(
        manager.actor,
        (tx) =>
          tx`insert into app.core_operations (kind, subject, actor_type, user_id) values ('save', 'x', 'human', ${manager.userId})`,
      ),
    ).rejects.toMatchObject(refused);
    // Even the owner cannot rewrite a finished operation or delete it.
    await expect(
      sql()`update app.core_operations set subject = 'otro' where id = ${operationId}`,
    ).rejects.toMatchObject(refused);
    await expect(
      sql()`update app.core_operations set status = 'applying' where id = ${operationId}`,
    ).rejects.toMatchObject(refused);
    await expect(
      sql()`delete from app.core_operations where id = ${operationId}`,
    ).rejects.toMatchObject(refused);
  });

  it("refuses an operation for an inactive user and a second operation in one transaction", async () => {
    const inactive = await createTestUser("admin", { active: false });
    try {
      await expect(
        withActor(inactive.actor, (tx) =>
          beginOperation(tx, { kind: "save", subject: model.subject, summary: { key: "a.b" } }),
        ),
      ).rejects.toMatchObject(refused);
    } finally {
      await deleteTestUsers([inactive]);
    }
    await expect(
      withActor(manager.actor, async (tx) => {
        await beginOperation(tx, { kind: "save", subject: model.subject, summary: { key: "a.b" } });
        await beginOperation(tx, { kind: "save", subject: model.subject, summary: { key: "a.b" } });
      }),
    ).rejects.toMatchObject({ code: "55000" });
  });

  it("keeps app.enable_audit for migrations only", async () => {
    await expect(
      withActor(admin.actor, (tx) => tx`select app.enable_audit(${model.table}::regclass, 'x')`),
    ).rejects.toMatchObject(refused);
  });
});
