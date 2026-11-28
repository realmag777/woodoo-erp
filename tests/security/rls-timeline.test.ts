// Row Level Security and the definer functions of the timeline, notes and notifications, tested
// directly against the database with different users (stage 2.8; DIRECTRICES 2.3, 12.3, 14.1):
// - app.record_timeline_changes / app.record_people / app.mentionable_people / app.my_notifications
//   check the record under the caller's own RLS first: nothing for an unreadable record, a wrong
//   id, a row the record table's policy hides (a sales user and another person's profile), or a
//   key without read; the colleague's change for a sales user who may read the record;
// - the internal functions that read past RLS are executable by app_record_reader only, which
//   nobody can log in as or switch to;
// - notes: read with read on the record; written only in an operation, by people; changed only
//   by the author (or deleted by an admin); never hard-deleted;
// - the audit entries of a note: an auditor without read on the note's record sees none.
import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { closeDb, withActor, type Actor, type Tx } from "@/core/db";
import { createEngine, type Engine } from "@/core/engine";
import { createMemoryModuleStateStore } from "@/core/modules";
import { NOTE_SUBJECT } from "@/core/timeline/types";
import { createAllTypesModel, type AllTypesModel } from "@/tests/fixtures/models/all-types";
import {
  asSystem,
  closeFixtureDb,
  createTestUser,
  deleteTestUsers,
  fixtureDb,
  insertKey,
  skipDb,
  type TestUser,
} from "@/tests/helpers/db";

const refused = { code: "42501" };

describe.skipIf(skipDb)("timeline, notes and notifications under RLS", () => {
  let open: AllTypesModel; // manager delete, sales write, warehouse read, readonly none
  let closed: AllTypesModel; // sales write only (the manager may not read it)
  let engine: Engine;
  let admin: TestUser;
  let manager: TestUser;
  let sales: TestUser;
  let sales2: TestUser;
  let readonly: TestUser;
  let recordId: string;
  let closedId: string;
  let noteId: string;
  let closedNoteId: string;

  const changes = (actor: Actor, subject: string, id: string) =>
    withActor(
      actor,
      (tx) => tx<{ user_id: string | null }[]>`
        select user_id::text from app.record_timeline_changes(${subject}, ${id}::uuid, null, null, 50)
      `,
    );

  beforeAll(async () => {
    const suffix = randomUUID().replace(/-/g, "").slice(0, 10);
    open = await createAllTypesModel(`t_rt_${suffix}`, undefined, { timeline: true });
    closed = await createAllTypesModel(
      `t_rc_${suffix}`,
      { manager: "none", sales: "write", warehouse: "none", readonly: "none" },
      { timeline: true },
    );
    engine = await createEngine([], {
      // Record pages: only models with one have a timeline.
      extraModels: [
        { ...open.definition, recordPath: "/t/open" },
        { ...closed.definition, recordPath: "/t/closed" },
      ],
      moduleState: createMemoryModuleStateStore(),
    });
    [admin, manager, sales, sales2, readonly] = await Promise.all([
      createTestUser("admin"),
      createTestUser("manager"),
      createTestUser("sales"),
      createTestUser("sales"),
      createTestUser("readonly"),
    ]);
    [recordId] = (await open.seed([{ name: "Abierto" }])) as [string];
    [closedId] = (await closed.seed([{ name: "Cerrado" }])) as [string];
    // A colleague's change, and a note on each record by sales.
    await engine.records.save(sales2.actor, open.subject, { id: recordId, values: { qty: 2 } });
    noteId = (
      await engine.timeline.createNote(sales.actor, {
        subject: open.subject,
        recordId,
        body: "Nota visible",
        mentions: [],
      })
    ).noteId;
    closedNoteId = (
      await engine.timeline.createNote(sales.actor, {
        subject: closed.subject,
        recordId: closedId,
        body: "Nota del modelo cerrado",
        mentions: [],
      })
    ).noteId;
  });

  afterAll(async () => {
    // The run's notes; a system job: notes are audited.
    const subjects = [open?.subject, closed?.subject].filter((s): s is string => Boolean(s));
    if (subjects.length > 0) {
      await asSystem((tx) => tx`delete from app.core_notes where subject in ${tx(subjects)}`);
    }
    await open?.drop();
    await closed?.drop();
    await deleteTestUsers([admin, manager, sales, sales2, readonly].filter(Boolean));
    await closeFixtureDb();
    await closeDb();
  });

  describe("record_timeline_changes", () => {
    it("gives a sales user a colleague's change on a record they may read", async () => {
      const rows = await changes(sales.actor, open.subject, recordId);
      expect(rows.map((row) => row.user_id)).toContain(sales2.userId);
    });

    it("gives nothing for a subject without a timeline (no record page), whoever asks", async () => {
      const [settings] = await fixtureDb()<{ id: string }[]>`
        select id::text from app.core_settings limit 1
      `;
      expect(settings).toBeDefined();
      expect(await changes(sales.actor, "core.settings", settings?.id as string)).toEqual([]);
      expect(await changes(admin.actor, "core.settings", settings?.id as string)).toEqual([]);
    });

    it("gives nothing for an unreadable record, a wrong id or another model's id (IDOR)", async () => {
      expect(await changes(readonly.actor, open.subject, recordId)).toEqual([]);
      expect(await changes(manager.actor, closed.subject, closedId)).toEqual([]);
      expect(await changes(sales.actor, open.subject, randomUUID())).toEqual([]);
      expect(await changes(sales.actor, open.subject, closedId)).toEqual([]);
      expect(await changes(sales.actor, "no_such.model", recordId)).toEqual([]);
      expect(await changes(sales.actor, NOTE_SUBJECT, noteId)).toEqual([]);
    });

    it("applies the record table's own RLS: a row hidden from the caller gives nothing", async () => {
      // An admin edits the sales user's profile: the profile row is visible to sales (own
      // profile) but sales may not read core.user, so its history stays closed.
      await engine.records.save(admin.actor, "core.user", {
        id: sales2.userId,
        values: { display_name: `Prueba ${randomUUID().slice(0, 4)}` },
      });
      expect(await changes(sales2.actor, "core.user", sales2.userId)).toEqual([]);
      expect((await changes(admin.actor, "core.user", sales2.userId)).length).toBeGreaterThan(0);
    });

    it("gives keys the changes only with read on the model (key ∩ role)", async () => {
      const without = await insertKey(sales, "mcp", { models: {} });
      const withRead = await insertKey(sales, "mcp", { models: { [open.subject]: "read" } });
      const agent = (keyId: string): Actor => ({
        kind: "agent",
        userId: sales.userId,
        keyId,
        keyName: "k",
      });
      expect(await changes(agent(without), open.subject, recordId)).toEqual([]);
      expect((await changes(agent(withRead), open.subject, recordId)).length).toBeGreaterThan(0);
      // A key of a reader whose role cannot read gets nothing, whatever its map.
      const keyOfReadonly = await insertKey(readonly, "rest", {
        models: { [open.subject]: "read" },
      });
      expect(
        await changes(
          { kind: "integration", userId: readonly.userId, keyId: keyOfReadonly, keyName: "k" },
          open.subject,
          recordId,
        ),
      ).toEqual([]);
    });
  });

  describe("the other checked functions", () => {
    const peopleOf = (actor: Actor, subject: string, id: string) =>
      withActor(actor, (tx) => tx`select user_id from app.record_people(${subject}, ${id}::uuid)`);
    const mentionable = (actor: Actor, subject: string, id: string) =>
      withActor(
        actor,
        (tx) =>
          tx`select user_id from app.mentionable_people(${subject}, ${id}::uuid, '', null, 20)`,
      );

    it("names people and lists mentionable people only for a readable record", async () => {
      expect((await peopleOf(sales.actor, open.subject, recordId)).length).toBeGreaterThan(0);
      expect(await peopleOf(readonly.actor, open.subject, recordId)).toEqual([]);
      expect(await peopleOf(manager.actor, closed.subject, closedId)).toEqual([]);
      expect((await mentionable(sales.actor, open.subject, recordId)).length).toBeGreaterThan(0);
      expect(await mentionable(readonly.actor, open.subject, recordId)).toEqual([]);
      expect(await mentionable(sales.actor, open.subject, randomUUID())).toEqual([]);
      // Keys write no notes, so they list nobody to mention.
      const key = await insertKey(sales, "mcp", { models: { [open.subject]: "write" } });
      expect(
        await mentionable(
          { kind: "agent", userId: sales.userId, keyId: key, keyName: "k" },
          open.subject,
          recordId,
        ),
      ).toEqual([]);
    });

    it("lets only app_record_reader run the internal readers", async () => {
      const internals = [
        (tx: Tx) =>
          tx`select * from app.timeline_changes_internal(${open.subject}, ${recordId}::uuid, null, null, 5)`,
        (tx: Tx) =>
          tx`select * from app.record_people_internal(${open.subject}, ${recordId}::uuid)`,
        (tx: Tx) => tx`select * from app.mentionable_internal(${open.subject}, '', null, 5)`,
        (tx: Tx) => tx`select * from app.notifications_internal(false, 5)`,
        (tx: Tx) => tx`select app.mentionable_user(${sales.userId}::uuid, ${open.subject})`,
      ];
      for (const query of internals) {
        await expect(withActor(admin.actor, query)).rejects.toMatchObject(refused);
      }
    });

    it("keeps app_record_reader a role nobody logs in as or switches to", async () => {
      const [role] = await fixtureDb()<
        { rolcanlogin: boolean; rolsuper: boolean; rolbypassrls: boolean }[]
      >`select rolcanlogin, rolsuper, rolbypassrls from pg_roles where rolname = 'app_record_reader'`;
      expect(role).toEqual({ rolcanlogin: false, rolsuper: false, rolbypassrls: false });
      const owned = await fixtureDb()<{ name: string }[]>`
        select p.proname as name from pg_proc p
        join pg_roles r on r.oid = p.proowner
        where r.rolname = 'app_record_reader' order by 1
      `;
      expect(owned.map((row) => row.name)).toEqual([
        "mentionable_people",
        "my_notifications",
        "operation_records_readable",
        "record_people",
        "record_timeline_changes",
      ]);
      // Read-only by rule: every one of them is STABLE (a non-volatile function cannot write).
      const volatile = await fixtureDb()<{ name: string }[]>`
        select p.proname as name from pg_proc p
        join pg_roles r on r.oid = p.proowner
        where r.rolname = 'app_record_reader' and p.provolatile <> 's'
      `;
      expect(volatile).toEqual([]);
      const tables = await fixtureDb()<{ count: number }[]>`
        select count(*)::int as count from pg_class c join pg_roles r on r.oid = c.relowner
        where r.rolname = 'app_record_reader'
      `;
      expect(tables[0]?.count).toBe(0);
      await expect(
        withActor(admin.actor, (tx) => tx`set local role app_record_reader`),
      ).rejects.toMatchObject(refused);
      // No schema rights of its own beyond what `authenticated` has.
      const [create] = await fixtureDb()<{ ok: boolean }[]>`
        select has_schema_privilege('app_record_reader', 'app', 'create') as ok
      `;
      expect(create?.ok).toBe(false);
    });
  });

  describe("notes", () => {
    const visibleNotes = (actor: Actor, id: string) =>
      withActor(actor, (tx) => tx`select id from app.core_notes where id = ${id}::uuid`);

    it("are visible only with read on their record", async () => {
      expect(await visibleNotes(sales.actor, noteId)).toHaveLength(1);
      expect(await visibleNotes(manager.actor, noteId)).toHaveLength(1);
      expect(await visibleNotes(readonly.actor, noteId)).toHaveLength(0);
      expect(await visibleNotes(manager.actor, closedNoteId)).toHaveLength(0);
      const key = await insertKey(sales, "mcp", { models: {} });
      expect(
        await visibleNotes(
          { kind: "agent", userId: sales.userId, keyId: key, keyName: "k" },
          noteId,
        ),
      ).toHaveLength(0);
    });

    it("are written only inside an operation, by a person who reads the record", async () => {
      const insert = (tx: Tx, subject: string, id: string) => tx`
        insert into app.core_notes (subject, record_id, body) values (${subject}, ${id}::uuid, 'x')
      `;
      // Outside an operation: the audit trigger refuses.
      await expect(
        withActor(sales.actor, (tx) => insert(tx, open.subject, recordId)),
      ).rejects.toMatchObject(refused);
      // In an operation, on a record the manager cannot read: RLS refuses.
      await expect(
        withActor(manager.actor, async (tx) => {
          await tx`select app.operation_begin('save', ${NOTE_SUBJECT}, '{}'::jsonb)`;
          await insert(tx, closed.subject, closedId);
        }),
      ).rejects.toMatchObject(refused);
      // In an operation of another subject (sales may write the model): refused, so a note's
      // history always follows the note's record.
      await expect(
        withActor(sales.actor, async (tx) => {
          await tx`select app.operation_begin('save', ${open.subject}, '{}'::jsonb)`;
          await insert(tx, open.subject, recordId);
        }),
      ).rejects.toMatchObject(refused);
      await expect(
        withActor(admin.actor, async (tx) => {
          await tx`select app.operation_begin('save', 'core.user', '{}'::jsonb)`;
          await insert(tx, "core.user", sales2.userId);
        }),
      ).rejects.toMatchObject(refused);
      // A key cannot even open the operation.
      const key = await insertKey(sales, "mcp", { models: { [open.subject]: "write" } });
      await expect(
        withActor({ kind: "agent", userId: sales.userId, keyId: key, keyName: "k" }, async (tx) => {
          await tx`select app.operation_begin('save', ${NOTE_SUBJECT}, '{}'::jsonb)`;
        }),
      ).rejects.toMatchObject(refused);
    });

    it("change only by their author; never hard-deleted; the record stays the same", async () => {
      const update = (actor: Actor, set: (tx: Tx) => ReturnType<Tx>) =>
        withActor(actor, async (tx) => {
          await tx`select app.operation_begin('save', ${NOTE_SUBJECT}, '{}'::jsonb)`;
          return set(tx);
        });
      const byOther = await update(
        manager.actor,
        (tx) => tx`update app.core_notes set body = 'x' where id = ${noteId}`,
      );
      expect(byOther.count).toBe(0);
      await expect(
        update(
          sales.actor,
          (tx) => tx`update app.core_notes set record_id = ${closedId}::uuid where id = ${noteId}`,
        ),
      ).rejects.toMatchObject(refused);
      await expect(
        withActor(sales.actor, (tx) => tx`delete from app.core_notes where id = ${noteId}`),
      ).rejects.toMatchObject(refused);
      const [still] = await fixtureDb()<
        { body: string }[]
      >`select body from app.core_notes where id = ${noteId}`;
      expect(still?.body).toBe("Nota visible");
    });
  });

  describe("operations of notes", () => {
    let adminNoteOp: string;
    let salesNoteOp: string;
    let profileId: string;

    const visibleOps = (actor: Actor, op: string) =>
      withActor(actor, (tx) => tx`select id from app.core_operations where id = ${op}::uuid`);
    const undoEntries = (actor: Actor, op: string) =>
      withActor(
        actor,
        (tx) => tx<{ body: string | null }[]>`
          select after ->> 'body' as body from app.operation_undo_entries(${op}::uuid)
        `,
      );

    beforeAll(async () => {
      // A confidential note of the admin on a user's profile (sales and readonly read no users).
      profileId = sales2.userId;
      adminNoteOp = (
        await engine.timeline.createNote(admin.actor, {
          subject: "core.user",
          recordId: profileId,
          body: "Confidencial: revisión salarial",
          mentions: [],
        })
      ).operationId as string;
      salesNoteOp = (
        await engine.timeline.createNote(sales.actor, {
          subject: open.subject,
          recordId,
          body: "Nota de ventas",
          mentions: [],
        })
      ).operationId as string;
    });

    afterAll(async () => {
      await asSystem((tx) => tx`delete from app.core_notes where record_id = ${profileId}::uuid`);
    });

    it("are visible only to their author or to whoever reads the note's record", async () => {
      expect(await visibleOps(admin.actor, adminNoteOp)).toHaveLength(1);
      expect(await visibleOps(sales.actor, adminNoteOp)).toHaveLength(0);
      expect(await visibleOps(readonly.actor, adminNoteOp)).toHaveLength(0);
      const listed = await withActor(
        readonly.actor,
        // This test's note operations (the demo's notes on records readonly reads are visible).
        (tx) => tx`select id from app.core_operations
          where subject = ${NOTE_SUBJECT} and id in ${tx([adminNoteOp, salesNoteOp])}`,
      );
      expect(listed).toHaveLength(0);
      // On the open model: the manager reads it, readonly does not; the author always.
      expect(await visibleOps(manager.actor, salesNoteOp)).toHaveLength(1);
      expect(await visibleOps(readonly.actor, salesNoteOp)).toHaveLength(0);
      expect(await visibleOps(sales.actor, salesNoteOp)).toHaveLength(1);
    });

    it("give their entries and later changes to nobody else (undo, overwrite warning)", async () => {
      // Sales holds `undo` and write on core.note, but may not read users.
      expect(await undoEntries(sales.actor, adminNoteOp)).toEqual([]);
      expect(await undoEntries(readonly.actor, adminNoteOp)).toEqual([]);
      const later = await withActor(
        sales.actor,
        (tx) => tx`select * from app.operation_later_changes(${adminNoteOp}::uuid)`,
      );
      expect(later).toEqual([]);
      const subjects = await withActor(
        sales.actor,
        (tx) => tx`select * from app.operation_audit_subjects(${adminNoteOp}::uuid)`,
      );
      expect(subjects).toEqual([]);
      // Nor can they start an undo of it.
      await expect(
        withActor(
          sales.actor,
          (tx) =>
            tx`select app.operation_begin('undo', ${NOTE_SUBJECT}, '{}'::jsonb, ${adminNoteOp}::uuid)`,
        ),
      ).rejects.toMatchObject(refused);
      // The admin (the author) reads them.
      expect((await undoEntries(admin.actor, adminNoteOp)).map((row) => row.body)).toEqual([
        "Confidencial: revisión salarial",
      ]);
    });
  });

  describe("a forged undo", () => {
    it("writes no mention the undone operation did not record for that note", async () => {
      const first = await engine.timeline.createNote(sales.actor, {
        subject: open.subject,
        recordId,
        body: "Primera",
        mentions: [],
      });
      const second = await engine.timeline.createNote(sales.actor, {
        subject: open.subject,
        recordId,
        body: "Segunda",
        mentions: [],
      });
      const inUndo = (write: (tx: Tx) => Promise<unknown>) =>
        withActor(sales.actor, async (tx) => {
          await tx`
            select app.operation_begin('undo', ${NOTE_SUBJECT}, '{}'::jsonb, ${first.operationId}::uuid)
          `;
          return write(tx);
        });
      const invalid = { constraint_name: "core_notes_mention_invalid" };
      // A brand-new note with someone who may not be mentioned.
      await expect(
        inUndo(
          (tx) => tx`
            insert into app.core_notes (subject, record_id, body, mentions)
            values (${open.subject}, ${recordId}::uuid, 'x', array[${readonly.userId}]::uuid[])
          `,
        ),
      ).rejects.toMatchObject(invalid);
      // Another note than the undone operation's.
      await expect(
        inUndo(
          (tx) => tx`
            update app.core_notes set mentions = array[${readonly.userId}]::uuid[]
            where id = ${second.noteId}::uuid
          `,
        ),
      ).rejects.toMatchObject(invalid);
      // The undone operation's own note, with a mention it never recorded.
      await expect(
        inUndo(
          (tx) => tx`
            update app.core_notes set mentions = array[${readonly.userId}]::uuid[]
            where id = ${first.noteId}::uuid
          `,
        ),
      ).rejects.toMatchObject(invalid);
    });
  });

  describe("audit entries of notes", () => {
    it("are hidden from an auditor who may not read the note's record", async () => {
      const entriesOf = (actor: Actor, id: string) =>
        withActor(
          actor,
          (tx) =>
            tx`select id from app.core_audit_log where subject = ${NOTE_SUBJECT} and record_id = ${id}::uuid`,
        );
      // The manager holds `audit`: the note on the open model is visible, the closed one is not.
      expect((await entriesOf(manager.actor, noteId)).length).toBeGreaterThan(0);
      expect(await entriesOf(manager.actor, closedNoteId)).toEqual([]);
      // The author still reads their own entries where they read the record.
      expect((await entriesOf(sales.actor, closedNoteId)).length).toBeGreaterThan(0);
      expect(await entriesOf(readonly.actor, noteId)).toEqual([]);
    });
  });
});
