import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createChangeEngine, type ChangeEngine } from "@/core/changes";
import { closeDb, withActor, withAnonymous, type Actor } from "@/core/db";
import { createHooks } from "@/core/hooks";
import { createAdapterRegistry, createPostgresOutbox, createRecordService } from "@/core/records";
import {
  createFixtureModel,
  fixtureAdapter,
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

// Row Level Security of the 2.3 tables, tested directly against the database with different
// users (DIRECTRICES 2.3, 14.1): operations, audit log, previews, outbox, audited tables — with
// IDOR attempts (another user's preview, token, operation or audit entry by id).

const refused = { code: "42501" };

describe.skipIf(skipDb)("row level security of operations, audit, previews and outbox", () => {
  let model: FixtureModel;
  let engine: ChangeEngine;
  let alice: TestUser; // manager: write on the model
  let bob: TestUser; // manager too: a peer
  let reader: TestUser; // warehouse: read on the model
  let stranger: TestUser; // readonly: nothing on the model
  let operationId: string;
  let recordId: string;
  let previewId: string;
  let token: string;

  beforeAll(async () => {
    model = await createFixtureModel({
      admin: "delete",
      manager: "write",
      warehouse: "read",
      readonly: "none",
      sales: "none",
    });
    const adapters = createAdapterRegistry([fixtureAdapter(model.subject)]);
    const hooks = createHooks({ outbox: createPostgresOutbox() });
    engine = createChangeEngine({ adapters, hooks });
    [alice, bob, reader, stranger] = await Promise.all([
      createTestUser("manager"),
      createTestUser("manager"),
      createTestUser("warehouse"),
      createTestUser("readonly"),
    ]);
    const saved = await createRecordService({ adapters, hooks }).save(alice.actor, model.subject, {
      values: { name: "Privado" },
    });
    operationId = saved.operationId as string;
    recordId = saved.record.id;
    const preview = await engine.preview(alice.actor, {
      subject: model.subject,
      items: [{ op: "update", id: recordId, patch: { qty: 3 } }],
    });
    previewId = preview.previewId as string;
    token = preview.token as string;
  });

  afterAll(async () => {
    await model.drop();
    await deleteTestUsers([alice, bob, reader, stranger]);
    await deleteSubjects([model.subject]);
    await closeFixtureDb();
    await closeDb();
  });

  const count = async (actor: Actor, query: string, id: string) =>
    withActor(actor, async (tx) => {
      const rows = await tx.unsafe(query, [id]);
      return rows.length;
    });

  describe("core_operations", () => {
    const byId = "select id from app.core_operations where id = $1";

    it("shows an operation to its author and to readers of its subject only (IDOR)", async () => {
      expect(await count(alice.actor, byId, operationId)).toBe(1);
      expect(await count(reader.actor, byId, operationId)).toBe(1);
      expect(await count(stranger.actor, byId, operationId)).toBe(0);
    });

    it("is never written directly", async () => {
      await expect(
        withActor(
          alice.actor,
          (tx) => tx`update app.core_operations set status = 'failed' where id = ${operationId}`,
        ),
      ).rejects.toMatchObject(refused);
      await expect(
        withActor(
          alice.actor,
          (tx) => tx`delete from app.core_operations where id = ${operationId}`,
        ),
      ).rejects.toMatchObject(refused);
    });

    it("hides a person's operations from their own key unless the key grants the subject", async () => {
      const empty = await insertKey(alice, "mcp", { models: {} });
      const agent: Actor = { kind: "agent", userId: alice.userId, keyId: empty, keyName: "vacía" };
      expect(await count(agent, byId, operationId)).toBe(0);
      const subjects = await withActor(
        agent,
        (tx) => tx`select * from app.operation_audit_subjects(${operationId})`,
      );
      expect(subjects).toHaveLength(0);
      await expect(
        withActor(
          agent,
          (tx) =>
            tx`select app.operation_begin('undo', ${model.subject}, '{}'::jsonb, ${operationId})`,
        ),
      ).rejects.toMatchObject(refused);
      const granted = await insertKey(alice, "mcp", { models: { [model.subject]: "read" } });
      const reading: Actor = {
        kind: "agent",
        userId: alice.userId,
        keyId: granted,
        keyName: "lee",
      };
      expect(await count(reading, byId, operationId)).toBe(1);
    });

    it("lets nobody finish or mark another actor's operation", async () => {
      const opened = await withActor(
        alice.actor,
        (tx) => tx<{ id: string }[]>`select app.operation_begin('save', ${model.subject}) as id`,
      );
      const id = opened[0]?.id as string;
      await expect(
        withActor(bob.actor, (tx) => tx`select app.operation_finish(${id}, 'applied')`),
      ).rejects.toMatchObject(refused);
      await expect(
        withActor(bob.actor, (tx) => tx`select app.operation_mark_undone(${operationId})`),
      ).rejects.toMatchObject(refused);
      // A stranger cannot open an undo of an operation they cannot see...
      await expect(
        withActor(
          stranger.actor,
          (tx) =>
            tx`select app.operation_begin('undo', ${model.subject}, '{}'::jsonb, ${operationId})`,
        ),
      ).rejects.toMatchObject(refused);
      // ...nor learn its subjects.
      const subjects = await withActor(
        stranger.actor,
        (tx) => tx`select * from app.operation_audit_subjects(${operationId})`,
      );
      expect(subjects).toHaveLength(0);
    });

    it("refuses an undo by a reader: begin → finish → mark undone cannot fake an undo", async () => {
      // The reader sees the operation and holds `undo`, but has no write on the subject.
      await expect(
        withActor(reader.actor, async (tx) => {
          const [row] = await tx<{ id: string }[]>`
            select app.operation_begin('undo', ${model.subject}, '{}'::jsonb, ${operationId}) as id
          `;
          await tx`select app.operation_finish(${row?.id as string}, 'applied')`;
          await tx`select app.operation_mark_undone(${operationId})`;
        }),
      ).rejects.toMatchObject(refused);
      await expect(
        withActor(reader.actor, (tx) => tx`select app.operation_begin('save', ${model.subject})`),
      ).rejects.toMatchObject(refused);
      const [operation] = await fixtureDb()`
        select status, undone_by from app.core_operations where id = ${operationId}
      `;
      expect(operation).toEqual({ status: "applied", undone_by: null });
    });

    it("refuses an undo that restored nothing, even by someone with every right", async () => {
      // Asking `applied` for an undo that wrote nothing closes it as failed, and a failed undo
      // cannot mark anything undone.
      await expect(
        withActor(alice.actor, async (tx) => {
          const [row] = await tx<{ id: string }[]>`
            select app.operation_begin('undo', ${model.subject}, '{}'::jsonb, ${operationId}) as id
          `;
          const [closed] = await tx<{ status: string }[]>`
            select app.operation_finish(${row?.id as string}, 'applied') as status
          `;
          expect(closed).toEqual({ status: "failed" });
          await tx`select app.operation_mark_undone(${operationId})`;
        }),
      ).rejects.toMatchObject(refused);
      await expect(
        withActor(alice.actor, async (tx) => {
          await tx`select app.operation_begin('undo', ${model.subject}, '{}'::jsonb, ${operationId})`;
          await tx`select app.operation_mark_undone(${operationId})`;
        }),
      ).rejects.toMatchObject(refused);
      const [operation] = await fixtureDb()`
        select status from app.core_operations where id = ${operationId}
      `;
      expect(operation).toEqual({ status: "applied" });
    });

    it("refuses to mark an operation undone by an undo that changed other records", async () => {
      const [unrelated] = (await model.seed([{ name: "Ajeno" }])) as [string];
      await expect(
        withActor(alice.actor, async (tx) => {
          const [row] = await tx<{ id: string }[]>`
            select app.operation_begin('undo', ${model.subject}, '{}'::jsonb, ${operationId}) as id
          `;
          const id = row?.id as string;
          await tx`update ${tx(model.table)} set qty = 5 where id = ${unrelated}`;
          await tx`select app.operation_finish(${id}, 'applied')`;
          await tx`select app.operation_mark_undone(${operationId})`;
        }),
      ).rejects.toMatchObject(refused);
      // Nor by creating records under a subject it did not declare for compensation.
      await expect(
        withActor(alice.actor, async (tx) => {
          const [row] = await tx<{ id: string }[]>`
            select app.operation_begin('undo', ${model.subject}, '{}'::jsonb, ${operationId}) as id
          `;
          await tx`insert into ${tx(model.table)} (name) values ('Inventado')`;
          await tx`select app.operation_finish(${row?.id as string}, 'applied')`;
          await tx`select app.operation_mark_undone(${operationId})`;
        }),
      ).rejects.toMatchObject(refused);
      const [operation] = await fixtureDb()`
        select status from app.core_operations where id = ${operationId}
      `;
      expect(operation).toEqual({ status: "applied" });
    });

    it("refuses fake history: unknown kinds, subjects without write, invented counts", async () => {
      await expect(
        withActor(
          alice.actor,
          (tx) => tx`select app.operation_begin('invented', ${model.subject})`,
        ),
      ).rejects.toMatchObject({ code: "22023" });
      await expect(
        withActor(alice.actor, (tx) => tx`select app.operation_begin('save', 'users')`),
      ).rejects.toMatchObject(refused);
      await expect(
        withActor(
          alice.actor,
          (tx) =>
            tx`select app.operation_begin('save', ${model.subject}, '{}'::jsonb, null, array['x'])`,
        ),
      ).rejects.toMatchObject({ code: "22023" });
      // The count is what the audit log says, and a failed operation wrote nothing.
      const [counted] = await withActor(alice.actor, async (tx) => {
        const [row] = await tx<{ id: string }[]>`
          select app.operation_begin('save', ${model.subject}) as id
        `;
        const id = row?.id as string;
        await tx`select app.operation_finish(${id}, 'applied')`;
        return tx<{ record_count: number }[]>`
          select record_count from app.core_operations where id = ${id}
        `;
      });
      expect(counted).toEqual({ record_count: 0 });
      await expect(
        withActor(alice.actor, async (tx) => {
          const [row] = await tx<{ id: string }[]>`
            select app.operation_begin('save', ${model.subject}) as id
          `;
          await tx`insert into ${tx(model.table)} (name) values ('Escrito')`;
          await tx`select app.operation_finish(${row?.id as string}, 'failed')`;
        }),
      ).rejects.toMatchObject({ code: "22023" });
    });
  });

  describe("core_audit_log", () => {
    const byRecord = "select id from app.core_audit_log where record_id = $1";

    it("shows another person's entries only with `audit` and read on the subject (IDOR by record id)", async () => {
      // Alice wrote it; Bob (manager) holds `audit`; the reader (warehouse) reads the model but
      // has no `audit`; the stranger has neither (2.7b).
      expect(await count(alice.actor, byRecord, recordId)).toBe(1);
      expect(await count(bob.actor, byRecord, recordId)).toBe(1);
      expect(await count(reader.actor, byRecord, recordId)).toBe(0);
      expect(await count(stranger.actor, byRecord, recordId)).toBe(0);
    });

    it("hides entries from an agent whose key does not grant the subject", async () => {
      const keyId = await insertKey(alice, "mcp", { models: {} });
      const agent: Actor = { kind: "agent", userId: alice.userId, keyId, keyName: "vacía" };
      expect(await count(agent, byRecord, recordId)).toBe(0);
    });

    it("never lets a key read its owner's entries made in person: keys never hold `audit`", async () => {
      const keyId = await insertKey(alice, "mcp", { models: { [model.subject]: "write" } });
      const agent: Actor = { kind: "agent", userId: alice.userId, keyId, keyName: "lee" };
      expect(await count(agent, byRecord, recordId)).toBe(0);
    });

    it("gives an operation's entries to a colleague only with `undo` and write on its subjects", async () => {
      const entries = "select id from app.operation_undo_entries($1)";
      expect(await count(bob.actor, entries, operationId)).toBe(1);
      // Read and `undo`, but no write on the model.
      expect(await count(reader.actor, entries, operationId)).toBe(0);
      expect(await count(stranger.actor, entries, operationId)).toBe(0);
    });

    it("lists later changes of an operation's records by field name only, never values", async () => {
      await createRecordService({
        adapters: createAdapterRegistry([fixtureAdapter(model.subject)]),
        hooks: createHooks({ outbox: createPostgresOutbox() }),
      }).save(bob.actor, model.subject, { id: recordId, values: { qty: 7 } });
      const rows = await withActor(
        alice.actor,
        (tx) => tx`select * from app.operation_later_changes(${operationId})`,
      );
      expect(rows).toEqual([
        expect.objectContaining({ subject: model.subject, changed_fields: ["qty"] }),
      ]);
      expect(Object.keys(rows[0] ?? {}).sort()).toEqual(
        ["changed_fields", "custom_keys", "operation_id", "record_id", "subject"].sort(),
      );
      expect(
        await count(stranger.actor, "select * from app.operation_later_changes($1)", operationId),
      ).toBe(0);
    });

    it("names people for the audit page only to who holds `audit`", async () => {
      const people = "select user_id from app.audit_people() where user_id = $1";
      expect(await count(alice.actor, people, reader.userId)).toBe(1);
      expect(await count(reader.actor, people, alice.userId)).toBe(0);
      const keyId = await insertKey(alice, "mcp", { models: { [model.subject]: "read" } });
      const agent: Actor = { kind: "agent", userId: alice.userId, keyId, keyName: "lee" };
      expect(await count(agent, people, reader.userId)).toBe(0);
    });
  });

  describe("core_previews", () => {
    const byId = "select id from app.core_previews where id = $1";

    it("shows a preview only to its user and key (IDOR)", async () => {
      expect(await count(alice.actor, byId, previewId)).toBe(1);
      expect(await count(bob.actor, byId, previewId)).toBe(0);
      const keyId = await insertKey(alice, "mcp", { models: { [model.subject]: "write" } });
      const agent: Actor = { kind: "agent", userId: alice.userId, keyId, keyName: "propia" };
      expect(await count(agent, byId, previewId)).toBe(0);
    });

    it("does not let another user consume, delete or apply it", async () => {
      const touched = await withActor(
        bob.actor,
        (tx) =>
          tx`update app.core_previews set used_at = now() where id = ${previewId} returning id`,
      );
      expect(touched).toHaveLength(0);
      const removed = await withActor(
        bob.actor,
        (tx) => tx`delete from app.core_previews where id = ${previewId} returning id`,
      );
      expect(removed).toHaveLength(0);
      await expect(engine.apply(bob.actor, token, 1)).rejects.toMatchObject({
        code: "confirmation_invalid",
      });
      expect(
        await count(
          alice.actor,
          "select id from app.core_previews where id = $1 and used_at is null",
          previewId,
        ),
      ).toBe(1);
    });

    it("refuses to consume an expired preview, even directly", async () => {
      const preview = await engine.preview(alice.actor, {
        subject: model.subject,
        items: [{ op: "update", id: recordId, patch: { qty: 4 } }],
      });
      await fixtureDb()`
        update app.core_previews set expires_at = now() - interval '1 second'
        where id = ${preview.previewId as string}
      `;
      await expect(
        withActor(
          alice.actor,
          (tx) =>
            tx`update app.core_previews set used_at = now() where id = ${preview.previewId as string}`,
        ),
      ).rejects.toMatchObject(refused);
    });

    it("keeps a preview's content fixed, even for its owner", async () => {
      await expect(
        withActor(
          alice.actor,
          (tx) => tx`update app.core_previews set record_count = 99 where id = ${previewId}`,
        ),
      ).rejects.toMatchObject(refused);
    });

    it("stamps user, key and expiry itself", async () => {
      const keyId = await insertKey(alice, "rest", { models: { [model.subject]: "write" } });
      const integration: Actor = {
        kind: "integration",
        userId: alice.userId,
        keyId,
        keyName: "ERP",
      };
      const [row] = await withActor(
        integration,
        (tx) =>
          tx<{ user_id: string; key_id: string; minutes: number }[]>`
          insert into app.core_previews
            (token_hash, operation_kind, subject, change_set, change_set_hash, record_count)
          values (${Buffer.alloc(32, 7)}, 'bulk', ${model.subject}, '{}'::jsonb, ${Buffer.alloc(32, 8)}, 1)
          returning user_id, key_id, round(extract(epoch from expires_at - now()) / 60)::int as minutes
        `,
      );
      expect(row).toEqual({ user_id: alice.userId, key_id: keyId, minutes: 15 });
    });
  });

  describe("core_event_outbox and core_audited_tables", () => {
    it("gives no direct access to the outbox", async () => {
      await expect(
        withActor(alice.actor, (tx) => tx`select id from app.core_event_outbox`),
      ).rejects.toMatchObject(refused);
      await expect(
        withActor(
          alice.actor,
          (tx) => tx`insert into app.core_event_outbox (event, payload) values ('a.b', '{}')`,
        ),
      ).rejects.toMatchObject(refused);
    });

    it("appends events only inside an open operation of the actor", async () => {
      await expect(
        withActor(alice.actor, (tx) => tx`select app.outbox_append('a.b', '{}', true)`),
      ).rejects.toMatchObject(refused);
      await expect(
        withActor(alice.actor, async (tx) => {
          const [row] = await tx<{ id: string }[]>`
            select app.operation_begin('save', ${model.subject}) as id
          `;
          await tx`select app.operation_finish(${row?.id as string}, 'applied')`;
          await tx`select app.outbox_append('a.b', '{}', true)`;
        }),
      ).rejects.toMatchObject(refused);
    });

    it("lets users read the audited tables registry but not change it", async () => {
      const rows = await withActor(
        stranger.actor,
        (tx) => tx`select subject from app.core_audited_tables where table_name = ${model.table}`,
      );
      expect(rows).toEqual([{ subject: model.subject }]);
      await expect(
        withActor(
          alice.actor,
          (tx) => tx`delete from app.core_audited_tables where table_name = ${model.table}`,
        ),
      ).rejects.toMatchObject(refused);
    });

    it("gives anon nothing", async () => {
      for (const table of [
        "core_operations",
        "core_audit_log",
        "core_previews",
        "core_event_outbox",
        "core_audited_tables",
      ]) {
        await expect(
          withAnonymous((tx) => tx`select 1 from ${tx(`app.${table}`)}`),
        ).rejects.toMatchObject(refused);
      }
      await expect(
        withAnonymous((tx) => tx`select app.outbox_append('a.b', '{}', false)`),
      ).rejects.toMatchObject(refused);
    });
  });
});
