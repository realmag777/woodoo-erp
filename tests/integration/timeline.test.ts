// The record timeline, notes, mentions and the bell against the database (stage 2.8; DIRECTRICES
// 3.6, 12.1–12.3, 14.1, 14.2): the timeline merges audit entries, notes and module entries newest
// first, page by page, under each filter; a sales user sees a colleague's change on a record they
// may read — without fields hidden from them —, and nothing for a record they may not read, a
// wrong id or a key without read; mentions keep only picked, mentionable people (a forged id, an
// inactive person, someone without read on the model are not mentions); one notification per
// mentioned person, none for the author; only the owner reads or marks a notification, and
// opening one checks the record again; the 15-minute window is the database's; undo of writing,
// editing and deleting a note; agent and integration actors are named with their key.
import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { auditEntryView } from "@/core/audit/view";
import { closeDb, withActor, type Actor } from "@/core/db";
import { createEngine, type Engine } from "@/core/engine";
import { createMemoryModuleStateStore } from "@/core/modules";
import type { ModelDefinition } from "@/core/models/types";
import { PermissionError } from "@/core/permissions";
import { RecordError } from "@/core/records/errors";
import {
  createNote,
  deleteNote,
  loadTimeline,
  notificationsList,
  notificationsSummary,
  searchMentions,
  updateNote,
} from "@/core/timeline/actions";
import { decodeCursor } from "@/core/timeline/cursor";
import type { TimelineItem } from "@/core/timeline/service";
import { NOTE_SUBJECT } from "@/core/timeline/types";
import { firstTimelinePage, timelinePageView } from "@/core/timeline/view";
import { createViewContext } from "@/core/views/format";
import { previewUndoForView } from "@/core/views/record-actions";
import es from "@/messages/es.json";
import { fixtureAlpha } from "@/tests/fixtures/modules/fixture_alpha/manifest";
import betaEs from "@/tests/fixtures/modules/fixture_beta/i18n/es.json";
import { fixtureBeta } from "@/tests/fixtures/modules/fixture_beta/manifest";
import { createAllTypesModel, type AllTypesModel } from "@/tests/fixtures/models/all-types";
import {
  asSystem,
  closeFixtureDb,
  createTestUser,
  deleteSubjects,
  deleteTestUsers,
  fixtureDb,
  grantSubject,
  insertKey,
  setProfile,
  skipDb,
  uniqueSubject,
  type TestUser,
} from "@/tests/helpers/db";

const current = vi.hoisted(() => ({
  actor: null as null | Actor,
  engine: null as unknown,
  origin: "http://127.0.0.1:3300",
}));
vi.mock("@/core/auth/session", () => ({
  requireUser: async () => {
    if (!current.actor) throw new Error("no user");
    return { actor: current.actor, user: {} };
  },
}));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ host: "127.0.0.1:3300", origin: current.origin }),
}));
vi.mock("next-intl/server", () => ({
  getLocale: async () => "es",
  getTranslations: async () => (key: string) => key,
}));
vi.mock("@/app/_server/engine", () => ({ getEngine: async () => current.engine }));

import {
  createNoteAction,
  loadTimelineAction,
  markNotificationsReadAction,
  notificationsListAction,
  notificationsSummaryAction,
  openNotificationAction,
  searchMentionsAction,
} from "@/app/_server/timeline-actions";

/** The real Spanish catalog, plus fixture_beta's own (module keys are `<module>.<key>`). */
function translate(key: string, params?: Record<string, string | number>): string {
  const [catalog, path] = key.startsWith("fixture_beta.")
    ? [betaEs, key.slice("fixture_beta.".length)]
    : [es, key];
  const found = path
    .split(".")
    .reduce<unknown>(
      (node, part) => (node as Record<string, unknown> | undefined)?.[part],
      catalog,
    );
  if (typeof found !== "string") return key;
  return found.replace(/\{(\w+)[^}]*\}/g, (_, name: string) =>
    String(params?.[name] ?? `{${name}}`),
  );
}

const context = createViewContext("es", translate);
const allowAll = async () => true;

describe.skipIf(skipDb)("record timeline, notes, mentions and notifications", () => {
  let model: AllTypesModel;
  const costs = uniqueSubject("t_costs");
  let definition: ModelDefinition;
  let engine: Engine;
  let admin: TestUser;
  let manager: TestUser; // delete on the model, `undo`
  let sales: TestUser; // write on the model, `undo`
  let warehouse: TestUser; // read on the model
  let readonly: TestUser; // nothing on the model
  let inactive: TestUser; // sales, deactivated
  let recordId: string;
  let otherId: string;
  const tag = randomUUID().slice(0, 6);
  const names: Record<string, string> = {};

  const nameOf = (user: TestUser) => names[user.userId] as string;
  const pick = (...users: TestUser[]) =>
    users.map((user) => ({ id: user.userId, name: nameOf(user) }));

  async function allKeys(actor: Actor, filter: "all" | "notes" | "changes", limit = 2) {
    const keys: string[] = [];
    let cursor: string | null = null;
    for (let guard = 0; guard < 100; guard++) {
      const page = await engine.timeline.page(actor, {
        subject: model.subject,
        recordId,
        filter,
        cursor: cursor ? decodeCursor(cursor) : null,
        limit,
      });
      keys.push(...page.items.map((item: TimelineItem) => item.key));
      cursor = page.next;
      if (!cursor) break;
    }
    return keys;
  }

  async function notificationsOf(user: TestUser) {
    return fixtureDb()<{ id: string; note_id: string; read_at: Date | null }[]>`
      select id::text, note_id::text, read_at from app.core_notifications
      where user_id = ${user.userId} order by created_at
    `;
  }

  beforeAll(async () => {
    model = await createAllTypesModel(
      `t_tl_${randomUUID().replace(/-/g, "").slice(0, 10)}`,
      undefined,
      { timeline: true },
    );
    // A record page, and a field only the manager may see (`visibleTo` a capability only the
    // manager holds): the manager writes it, nobody else sees it (a hidden field is not
    // writable either, carried over from 2.4).
    await grantSubject(costs, "capability", { manager: "write" });
    definition = {
      ...model.definition,
      recordPath: "/t/timeline",
      fields: {
        ...model.definition.fields,
        price: {
          ...model.definition.fields.price,
          visibleTo: { subject: costs, level: "read" },
        },
      },
    } as ModelDefinition;
    engine = await createEngine([fixtureAlpha, fixtureBeta], {
      extraModels: [definition],
      moduleState: createMemoryModuleStateStore(),
    });
    current.engine = engine;
    [admin, manager, sales, warehouse, readonly, inactive] = await Promise.all([
      createTestUser("admin"),
      createTestUser("manager"),
      createTestUser("sales"),
      createTestUser("warehouse"),
      createTestUser("readonly"),
      createTestUser("sales"),
    ]);
    const people: [TestUser, string][] = [
      [admin, `Ada Admin ${tag}`],
      [manager, `Marta Gerente ${tag}`],
      [sales, `Sara Ventas ${tag}`],
      [warehouse, `Walter Almacén ${tag}`],
      [readonly, `Rita Lectora ${tag}`],
      [inactive, `Iván Inactivo ${tag}`],
    ];
    await asSystem(async (tx) => {
      for (const [user, name] of people) {
        names[user.userId] = name;
        await tx`update app.core_profiles set display_name = ${name} where user_id = ${user.userId}`;
      }
    });
    await setProfile(inactive, { active: false });
    [recordId, otherId] = (await model.seed([
      { name: "Camiseta", price: 1250, stage: "draft" },
      { name: "Taza", price: 800 },
    ])) as [string, string];
  });

  afterAll(async () => {
    current.engine = null;
    // The run's notes (their notifications go with them); a system job: notes are audited.
    if (model)
      await asSystem((tx) => tx`delete from app.core_notes where subject = ${model.subject}`);
    await model?.drop();
    await deleteSubjects([costs]);
    await deleteTestUsers([admin, manager, sales, warehouse, readonly, inactive].filter(Boolean));
    await closeFixtureDb();
    await closeDb();
  });

  beforeEach(() => {
    current.actor = null;
    current.origin = "http://127.0.0.1:3300";
  });

  describe("reading", () => {
    it("shows a colleague's change to sales, old → new, without hidden fields", async () => {
      await engine.records.save(manager.actor, model.subject, {
        id: recordId,
        values: { name: "Camiseta azul", price: 1599, stage: "sent" },
      });
      const page = await timelinePageView(
        engine,
        sales.actor,
        { subject: model.subject, recordId },
        context,
      );
      const change = page.entries.find(
        (entry) => entry.kind === "change" && entry.actor === nameOf(manager),
      );
      expect(change).toBeDefined();
      expect(change?.actorType).toBe("human");
      expect(change?.summary).toBe(es.timeline.summary.status);
      expect(change?.changes).toContainEqual({
        label: "test.fixture.name",
        before: "Camiseta",
        after: "Camiseta azul",
      });
      // The price is hidden from sales: neither label nor values reach the page's change rows
      // (only the rows: a timestamp of the page may hold the same digits).
      const rows = page.entries.flatMap((entry) => (entry.kind === "change" ? entry.changes : []));
      expect(rows.length).toBeGreaterThan(0);
      expect(rows.map((row) => row.label)).not.toContain("test.fixture.price");
      const values = rows.flatMap((row) => [row.before, row.after]);
      expect(values.filter((value) => /1599|15,99/.test(String(value)))).toEqual([]);
      // The fixture module's entry, translated; sales may undo the operation (holds `undo`).
      const moduleEntry = page.entries.find((entry) => entry.kind === "module");
      expect(moduleEntry?.summary).toBe(`Nota beta en ${model.subject}`);
      expect(change?.undoOperationId).toMatch(/^[0-9a-f-]{36}$/);
    });

    it("merges changes, notes and module entries newest first, page by page", async () => {
      for (const body of ["Primera", "Segunda"]) {
        await engine.timeline.createNote(sales.actor, {
          subject: model.subject,
          recordId,
          body,
          mentions: [],
        });
      }
      await engine.records.save(sales.actor, model.subject, { id: recordId, values: { qty: 3 } });

      const all = await allKeys(sales.actor, "all");
      const whole = await engine.timeline.page(sales.actor, {
        subject: model.subject,
        recordId,
        filter: "all",
        cursor: null,
        limit: 100,
      });
      expect(all).toEqual(whole.items.map((item) => item.key));
      expect(new Set(all).size).toBe(all.length);
      const times = whole.items.map((item) => item.at);
      expect([...times].sort().reverse()).toEqual(times);
      expect(whole.items.some((item) => item.source === "note")).toBe(true);
      expect(whole.items.some((item) => item.source === "change")).toBe(true);
      expect(all).toContain(`m:fixture_beta.note-${recordId}`);

      const notes = await allKeys(sales.actor, "notes");
      const changes = await allKeys(sales.actor, "changes");
      expect(notes.every((key) => key.startsWith("n:"))).toBe(true);
      expect(notes).toHaveLength(2);
      expect(changes.every((key) => !key.startsWith("n:"))).toBe(true);
      expect([...notes, ...changes].sort()).toEqual([...all].sort());
    });

    it("leaves out the entries of a disabled module (1.7)", async () => {
      await engine.modules.setEnabled("fixture_beta", false, admin.actor);
      try {
        const keys = await allKeys(sales.actor, "all", 50);
        expect(keys.some((key) => key.startsWith("m:"))).toBe(false);
      } finally {
        await engine.modules.setEnabled("fixture_beta", true, admin.actor);
      }
    });

    it("refuses a record the actor cannot read, a wrong id and a non-model subject (IDOR)", async () => {
      const query = { subject: model.subject, recordId, filter: "all" as const, cursor: null };
      await expect(engine.timeline.page(readonly.actor, query)).rejects.toBeInstanceOf(
        PermissionError,
      );
      await expect(
        engine.timeline.page(sales.actor, { ...query, recordId: randomUUID() }),
      ).rejects.toBeInstanceOf(RecordError);
      // An id of another model's table is not a record of this model.
      await expect(
        engine.timeline.page(sales.actor, { ...query, recordId: sales.userId }),
      ).rejects.toBeInstanceOf(RecordError);
      await expect(
        engine.timeline.page(sales.actor, { ...query, subject: NOTE_SUBJECT }),
      ).rejects.toBeInstanceOf(RecordError);
      // core.user: sales may not read users, not even their own profile's history.
      await expect(
        engine.timeline.page(sales.actor, {
          ...query,
          subject: "core.user",
          recordId: sales.userId,
        }),
      ).rejects.toBeInstanceOf(PermissionError);
    });

    it("logs refusals of the record page's first page at info, faults at error", async () => {
      const log = { info: vi.fn(), error: vi.fn() };
      const refused = await firstTimelinePage(
        engine,
        readonly.actor,
        model.subject,
        recordId,
        context,
        log,
      );
      expect(refused).toBeNull();
      expect(log.info).toHaveBeenCalledWith("timeline first page refused", {
        subject: model.subject,
        code: "forbidden",
      });
      const missing = await firstTimelinePage(
        engine,
        sales.actor,
        model.subject,
        randomUUID(),
        context,
        log,
      );
      expect(missing).toBeNull();
      expect(log.info).toHaveBeenLastCalledWith("timeline first page refused", {
        subject: model.subject,
        code: "not_found",
      });
      expect(log.error).not.toHaveBeenCalled();
      const broken = {
        ...engine,
        timeline: { ...engine.timeline, page: () => Promise.reject(new Error("database down")) },
      } as Engine;
      expect(
        await firstTimelinePage(broken, sales.actor, model.subject, recordId, context, log),
      ).toBeNull();
      expect(log.error).toHaveBeenCalledTimes(1);
      const ok = await firstTimelinePage(
        engine,
        sales.actor,
        model.subject,
        recordId,
        context,
        log,
      );
      expect(ok?.entries.length).toBeGreaterThan(0);
    });

    it("gives keys the timeline only with read on the model (key ∩ role)", async () => {
      const blind = await insertKey(sales, "mcp", { models: {} });
      const reader = await insertKey(sales, "rest", { models: { [model.subject]: "read" } });
      const agent: Actor = { kind: "agent", userId: sales.userId, keyId: blind, keyName: "ciega" };
      const integration: Actor = {
        kind: "integration",
        userId: sales.userId,
        keyId: reader,
        keyName: "lectora",
      };
      const query = { subject: model.subject, recordId, filter: "all" as const, cursor: null };
      await expect(engine.timeline.page(agent, query)).rejects.toBeInstanceOf(PermissionError);
      const page = await engine.timeline.page(integration, query);
      expect(page.items.some((item) => item.source === "change")).toBe(true);
      // The key holds no `undo`: no undo offered.
      const view = await timelinePageView(
        engine,
        integration,
        { subject: model.subject, recordId },
        context,
      );
      expect(view.entries.length).toBeGreaterThan(0);
      expect(view.entries.every((entry) => entry.undoOperationId === null)).toBe(true);
      // Keys never write notes (people only, for now).
      await expect(
        engine.timeline.createNote(integration, {
          subject: model.subject,
          recordId,
          body: "x",
          mentions: [],
        }),
      ).rejects.toBeInstanceOf(PermissionError);
    });

    it("names agent and integration actors with their key and owner", async () => {
      const agentKey = await insertKey(sales, "mcp", { models: { [model.subject]: "write" } });
      const restKey = await insertKey(sales, "rest", { models: { [model.subject]: "write" } });
      await engine.records.save(
        { kind: "agent", userId: sales.userId, keyId: agentKey, keyName: "Asistente IA" },
        model.subject,
        { id: otherId, values: { qty: 7 } },
      );
      await engine.records.save(
        { kind: "integration", userId: sales.userId, keyId: restKey, keyName: "Tienda online" },
        model.subject,
        { id: otherId, values: { qty: 8 } },
      );
      const page = await timelinePageView(
        engine,
        admin.actor,
        { subject: model.subject, recordId: otherId },
        context,
      );
      const agent = page.entries.find((entry) => entry.actorType === "agent");
      const integration = page.entries.find((entry) => entry.actorType === "integration");
      expect(agent?.actor).toBe(`Asistente IA (de ${nameOf(sales)})`);
      expect(integration?.actor).toBe(`Tienda online (de ${nameOf(sales)})`);
      expect(integration?.changes).toContainEqual({
        label: "test.fixture.qty",
        before: "7",
        after: "8",
      });
    });
  });

  describe("mentions", () => {
    it("lists active people who read the model, never the author", async () => {
      // By this run's tag (other tests' people may fill the first page of an empty query).
      const people = await engine.timeline.mentionable(sales.actor, model.subject, recordId, tag);
      const ids = people.map((person) => person.id);
      expect(ids).toEqual(expect.arrayContaining([admin.userId, manager.userId, warehouse.userId]));
      expect(ids).not.toContain(readonly.userId);
      expect(ids).not.toContain(inactive.userId);
      expect(ids).not.toContain(sales.userId);
      const marta = await engine.timeline.mentionable(sales.actor, model.subject, recordId, "gere");
      expect(marta.map((person) => person.id)).toEqual([manager.userId]);
      // Accents and case do not matter; LIKE wildcards are plain text.
      const walter = await engine.timeline.mentionable(
        sales.actor,
        model.subject,
        recordId,
        "ALMACEN",
      );
      expect(walter.map((person) => person.id)).toContain(warehouse.userId);
      expect(await engine.timeline.mentionable(sales.actor, model.subject, recordId, "%")).toEqual(
        [],
      );
      // Nothing for a reader without read, or for a record they cannot see.
      expect(
        await engine.timeline.mentionable(sales.actor, model.subject, randomUUID(), ""),
      ).toEqual([]);
      await expect(
        engine.timeline.mentionable(readonly.actor, model.subject, recordId, ""),
      ).rejects.toBeInstanceOf(PermissionError);
    });

    it("keeps only picked, mentionable people still named in the text", async () => {
      const forged = { id: readonly.userId, name: nameOf(readonly) };
      const body = [
        `@${nameOf(manager)} mira esto`,
        `@${nameOf(readonly)} (sin lectura)`,
        `@${nameOf(inactive)} (inactivo)`,
        `@${nameOf(admin)} escrito sin elegir`,
        `@Nadie ${randomUUID()}`,
      ].join(", ");
      const result = await engine.timeline.createNote(sales.actor, {
        subject: model.subject,
        recordId,
        body,
        mentions: [
          ...pick(manager, inactive, warehouse), // warehouse picked but not in the text
          forged,
          { id: randomUUID(), name: "Nadie" },
        ],
      });
      const [note] = await fixtureDb()<{ mentions: string[] }[]>`
        select mentions::text[] as mentions from app.core_notes where id = ${result.noteId}
      `;
      expect(note?.mentions).toEqual([manager.userId]);
    });

    it("creates one notification per mentioned person, none for the author, none twice", async () => {
      const before = (await notificationsOf(manager)).length;
      const created = await engine.timeline.createNote(sales.actor, {
        subject: model.subject,
        recordId,
        body: `@${nameOf(manager)} y @${nameOf(warehouse)} y yo, @${nameOf(sales)}`,
        mentions: pick(manager, warehouse, sales),
      });
      const [stored] = await fixtureDb()<{ mentions: string[] }[]>`
        select mentions::text[] as mentions from app.core_notes where id = ${created.noteId}
      `;
      // The author may name themself; it is stored but never notified.
      expect(stored?.mentions).toEqual([manager.userId, warehouse.userId, sales.userId]);
      const rows = await fixtureDb()<{ user_id: string }[]>`
        select user_id::text from app.core_notifications where note_id = ${created.noteId}
      `;
      expect(rows.map((row) => row.user_id).sort()).toEqual(
        [manager.userId, warehouse.userId].sort(),
      );
      expect((await notificationsOf(manager)).length).toBe(before + 1);

      // An edit that adds the admin notifies only the admin.
      await engine.timeline.updateNote(sales.actor, created.noteId, {
        body: `@${nameOf(manager)} y @${nameOf(warehouse)} y @${nameOf(admin)}`,
        mentions: pick(manager, warehouse, admin),
      });
      const after = await fixtureDb()<{ user_id: string }[]>`
        select user_id::text from app.core_notifications where note_id = ${created.noteId}
      `;
      expect(after.map((row) => row.user_id).sort()).toEqual(
        [manager.userId, warehouse.userId, admin.userId].sort(),
      );
    });

    it("refuses a mention of someone not mentionable written straight into the table", async () => {
      const attempt = withActor(sales.actor, async (tx) => {
        await tx`select app.operation_begin('save', ${NOTE_SUBJECT}, '{}'::jsonb)`;
        await tx`
          insert into app.core_notes (subject, record_id, body, mentions)
          values (${model.subject}, ${recordId}::uuid, 'hola', array[${readonly.userId}]::uuid[])
        `;
      });
      await expect(attempt).rejects.toMatchObject({
        constraint_name: "core_notes_mention_invalid",
      });
    });
  });

  describe("notifications", () => {
    it("lists, counts, marks read and opens a mention, checking the record again", async () => {
      await engine.timeline.createNote(sales.actor, {
        subject: model.subject,
        recordId,
        body: `@${nameOf(warehouse)} revisa el stock`,
        mentions: pick(warehouse),
      });
      expect(await engine.notifications.unreadCount(warehouse.actor)).toBeGreaterThan(0);
      const list = await engine.notifications.list(warehouse.actor);
      const item = list.find((row) => row.excerpt === `@${nameOf(warehouse)} revisa el stock`);
      expect(item).toMatchObject({
        actorName: nameOf(sales),
        readable: true,
        title: "Camiseta azul",
        href: `/t/timeline/${recordId}?tab=activity#note-${item?.noteId}`,
        read: false,
      });
      const opened = await engine.notifications.open(warehouse.actor, item?.id);
      expect(opened).toEqual({ status: "ok", href: item?.href });
      expect(
        (await engine.notifications.list(warehouse.actor)).find((row) => row.id === item?.id)?.read,
      ).toBe(true);

      // Warehouse loses read on the model: the item stays, without text, title or link.
      await grantSubject(model.subject, "model", { warehouse: "none" });
      try {
        const hidden = (await engine.notifications.list({ ...warehouse.actor })).find(
          (row) => row.id === item?.id,
        );
        expect(hidden).toMatchObject({ readable: false, excerpt: null, title: null, href: null });
        expect(await engine.notifications.open({ ...warehouse.actor }, item?.id)).toEqual({
          status: "refused",
        });
      } finally {
        await grantSubject(model.subject, "model", { warehouse: "read" });
      }

      expect(
        await engine.notifications.markRead({ ...warehouse.actor }, "all"),
      ).toBeGreaterThanOrEqual(0);
      expect(await engine.notifications.unreadCount({ ...warehouse.actor })).toBe(0);
      expect(await engine.notifications.markRead(warehouse.actor, "nonsense")).toBe(0);
    });

    it("lets only the owner, in person, read or mark a notification (IDOR)", async () => {
      const [mine] = await notificationsOf(manager);
      expect(mine).toBeDefined();
      const id = mine?.id as string;
      // Directly under RLS.
      const seen = await withActor(
        warehouse.actor,
        (tx) => tx`select id from app.core_notifications where id = ${id}`,
      );
      expect(seen).toHaveLength(0);
      const marked = await withActor(
        warehouse.actor,
        (tx) => tx`update app.core_notifications set read_at = now() where id = ${id}`,
      );
      expect(marked.count).toBe(0);
      // A key of the owner reads none of them either.
      const key = await insertKey(manager, "mcp", { models: { [model.subject]: "read" } });
      const agent: Actor = { kind: "agent", userId: manager.userId, keyId: key, keyName: "k" };
      expect(
        await withActor(agent, (tx) => tx`select id from app.core_notifications`),
      ).toHaveLength(0);
      expect(await engine.notifications.list(agent)).toEqual([]);
      expect(await engine.notifications.unreadCount(agent)).toBe(0);
      // Through the service and the server action.
      expect(await engine.notifications.open(warehouse.actor, id)).toEqual({ status: "refused" });
      expect(await engine.notifications.markRead(warehouse.actor, [id])).toBe(0);
      current.actor = warehouse.actor;
      expect(await openNotificationAction(id)).toEqual({ status: "refused" });
      expect((await markNotificationsReadAction([id])).marked).toBe(0);
      expect((await notificationsOf(manager)).find((row) => row.id === id)?.read_at).toBeNull();
      // Nor can anyone write a notification of their own.
      await expect(
        withActor(
          warehouse.actor,
          (tx) => tx`
          insert into app.core_notifications (user_id, subject, record_id, note_id)
          values (${manager.userId}, ${model.subject}, ${recordId}::uuid, ${mine?.note_id ?? ""}::uuid)
        `,
        ),
      ).rejects.toMatchObject({ code: "42501" });
    });

    it("serves the bell through its server actions, refusing other origins", async () => {
      current.actor = manager.actor;
      const summary = await notificationsSummaryAction();
      expect(summary.status).toBe("ok");
      const list = await notificationsListAction();
      expect(list.status === "ok" && list.items.length).toBeGreaterThan(0);
      current.origin = "https://evil.example";
      expect(await notificationsSummaryAction()).toEqual({ status: "error" });
      expect(await openNotificationAction(randomUUID())).toEqual({ status: "refused" });
      // Over the limit: "limited", nothing read.
      expect(await notificationsList(engine, manager.actor, async () => false)).toEqual({
        status: "limited",
      });
      expect(await notificationsSummary(engine, manager.actor, async () => false)).toEqual({
        status: "limited",
      });
    });
  });

  describe("notes", () => {
    it("hides notes on a record the reader cannot read (RLS, service, server action)", async () => {
      await engine.timeline.createNote(sales.actor, {
        subject: model.subject,
        recordId,
        body: "Nota privada del modelo",
        mentions: [],
      });
      const direct = await withActor(
        readonly.actor,
        (tx) => tx`select id from app.core_notes where record_id = ${recordId}::uuid`,
      );
      expect(direct).toHaveLength(0);
      current.actor = readonly.actor;
      const loaded = await loadTimelineAction({ subject: model.subject, recordId });
      expect(loaded).toEqual({ status: "error", message: "timeline.error" });
      const write = await createNoteAction({
        subject: model.subject,
        recordId,
        body: "hola",
        mentions: [],
      });
      expect(write.status).toBe("error");
      const mentions = await searchMentionsAction({ subject: model.subject, recordId, query: "a" });
      expect(mentions).toEqual({ status: "error" });
      // A note on a record nobody may read through RLS: core.user of the admin, by sales.
      await expect(
        engine.timeline.createNote(sales.actor, {
          subject: "core.user",
          recordId: admin.userId,
          body: "x",
          mentions: [],
        }),
      ).rejects.toBeInstanceOf(PermissionError);
    });

    it("saves, edits and deletes through the server actions with localized results", async () => {
      current.actor = sales.actor;
      const empty = await createNoteAction({
        subject: model.subject,
        recordId,
        body: "   ",
        mentions: [],
      });
      // The server action's translator is the mocked one (keys): the message is the field's key.
      expect(empty).toEqual({ status: "error", message: "timeline.errors.bodyLength" });
      const long = await createNote(
        engine,
        sales.actor,
        { subject: model.subject, recordId, body: "x".repeat(5001), mentions: [] },
        context,
      );
      expect(long).toEqual({
        status: "error",
        message: "Escribe una nota de entre 1 y 5.000 caracteres.",
      });
      const saved = await createNote(
        engine,
        sales.actor,
        { subject: model.subject, recordId, body: "Desde la acción", mentions: [] },
        context,
      );
      expect(saved).toMatchObject({ status: "saved", message: es.timeline.note.added });
      const [row] = await fixtureDb()<{ id: string }[]>`
        select id::text from app.core_notes where body = 'Desde la acción' and record_id = ${recordId}::uuid
      `;
      const same = await updateNote(
        engine,
        sales.actor,
        row?.id,
        { body: "Desde la acción", mentions: [] },
        context,
      );
      expect(same).toEqual({
        status: "saved",
        message: es.timeline.note.unchanged,
        operationId: null,
      });
      const removed = await deleteNote(engine, sales.actor, row?.id, context);
      expect(removed).toMatchObject({ status: "saved", message: es.timeline.note.deleted });
      expect(await deleteNote(engine, sales.actor, "nope", context)).toMatchObject({
        status: "error",
      });
      current.origin = "https://evil.example";
      expect(
        (await createNoteAction({ subject: model.subject, recordId, body: "x", mentions: [] }))
          .status,
      ).toBe("error");
      expect(await searchMentionsAction({ subject: model.subject, recordId, query: "a" })).toEqual({
        status: "error",
      });
      expect(await loadTimelineAction({ subject: model.subject, recordId })).toMatchObject({
        status: "error",
      });
    });

    it("searches mentions through the action, rate limited", async () => {
      current.actor = sales.actor;
      const found = await searchMentionsAction({ subject: model.subject, recordId, query: "gere" });
      expect(found).toEqual({
        status: "ok",
        people: [{ id: manager.userId, name: nameOf(manager) }],
      });
      expect(
        await searchMentions(
          engine,
          sales.actor,
          { subject: model.subject, recordId, query: "a" },
          async () => false,
        ),
      ).toEqual({
        status: "limited",
      });
      expect(await searchMentions(engine, sales.actor, { nope: 1 }, allowAll)).toEqual({
        status: "error",
      });
    });

    it("loads pages through the action, with a cursor", async () => {
      current.actor = sales.actor;
      const first = await loadTimelineAction({ subject: model.subject, recordId, filter: "notes" });
      expect(first.status).toBe("ok");
      const page = await loadTimeline(
        engine,
        sales.actor,
        { subject: model.subject, recordId, filter: "all", cursor: null },
        context,
      );
      expect(page.status === "ok" && page.entries.length).toBeGreaterThan(0);
      expect(await loadTimeline(engine, sales.actor, { bad: true }, context)).toMatchObject({
        status: "error",
      });
    });

    it("keeps the 15-minute window in the database", async () => {
      const own = await engine.timeline.createNote(sales.actor, {
        subject: model.subject,
        recordId,
        body: "Nota que envejece",
        mentions: [],
      });
      // Another person (not the author, not an admin) cannot change or delete it, even now.
      await expect(
        engine.timeline.updateNote(manager.actor, own.noteId, { body: "Cambiada", mentions: [] }),
      ).rejects.toBeInstanceOf(RecordError);
      await expect(engine.timeline.deleteNote(manager.actor, own.noteId)).rejects.toBeInstanceOf(
        RecordError,
      );
      // Twenty minutes later: the fixture moves the note's creation time (app.touch_row keeps
      // created_at, so its trigger is off for this one statement).
      await asSystem(async (tx) => {
        await tx`alter table app.core_notes disable trigger core_notes_touch_row`;
        await tx`update app.core_notes set created_at = now() - interval '20 minutes' where id = ${own.noteId}`;
        await tx`alter table app.core_notes enable trigger core_notes_touch_row`;
      });
      const late = await updateNote(
        engine,
        sales.actor,
        own.noteId,
        { body: "Tarde", mentions: [] },
        context,
      );
      expect(late).toEqual({ status: "error", message: es.timeline.errors.editWindow });
      const lateDelete = await deleteNote(engine, sales.actor, own.noteId, context);
      expect(lateDelete).toEqual({ status: "error", message: es.timeline.errors.deleteWindow });
      // Directly, around the service: the guard refuses too.
      await expect(
        withActor(sales.actor, async (tx) => {
          await tx`select app.operation_begin('save', ${NOTE_SUBJECT}, '{}'::jsonb)`;
          await tx`update app.core_notes set body = 'Directo' where id = ${own.noteId}`;
        }),
      ).rejects.toMatchObject({ constraint_name: "core_notes_edit_window" });
      // The admin may still delete it.
      const byAdmin = await engine.timeline.deleteNote(admin.actor, own.noteId);
      expect(byAdmin.operationId).toMatch(/^[0-9a-f-]{36}$/);
    });

    it("lets an undo write back a recorded mention of someone no longer mentionable", async () => {
      const created = await engine.timeline.createNote(sales.actor, {
        subject: model.subject,
        recordId,
        body: `@${nameOf(warehouse)} mira`,
        mentions: pick(warehouse),
      });
      const edited = await engine.timeline.updateNote(sales.actor, created.noteId, {
        body: "Ya no hace falta",
        mentions: [],
      });
      // Warehouse loses read on the model: no longer mentionable, but the undo restores it.
      await grantSubject(model.subject, "model", { warehouse: "none" });
      try {
        const preview = await engine.changes.previewUndo(sales.actor, edited.operationId as string);
        const applied = await engine.changes.apply(
          sales.actor,
          preview.token as string,
          preview.count,
        );
        expect(applied.status).toBe("applied");
        const [row] = await fixtureDb()<{ mentions: string[] }[]>`
          select mentions::text[] as mentions from app.core_notes where id = ${created.noteId}
        `;
        expect(row?.mentions).toEqual([warehouse.userId]);
      } finally {
        await grantSubject(model.subject, "model", { warehouse: "read" });
      }
    });

    it("undoes writing, editing and deleting a note (3.6)", async () => {
      const undo = async (operationId: string | null) => {
        const preview = await engine.changes.previewUndo(sales.actor, operationId as string);
        expect(preview.count).toBe(1);
        const applied = await engine.changes.apply(
          sales.actor,
          preview.token as string,
          preview.count,
        );
        expect(applied.status).toBe("applied");
      };
      const noteRow = async (id: string) => {
        const [row] = await fixtureDb()<{ body: string; deleted_at: Date | null }[]>`
          select body, deleted_at from app.core_notes where id = ${id}
        `;
        return row;
      };
      const created = await engine.timeline.createNote(sales.actor, {
        subject: model.subject,
        recordId,
        body: "Antes",
        mentions: [],
      });
      const edited = await engine.timeline.updateNote(sales.actor, created.noteId, {
        body: "Después",
        mentions: [],
      });
      await undo(edited.operationId);
      expect((await noteRow(created.noteId))?.body).toBe("Antes");
      const deleted = await engine.timeline.deleteNote(sales.actor, created.noteId);
      expect((await noteRow(created.noteId))?.deleted_at).not.toBeNull();
      await undo(deleted.operationId);
      expect((await noteRow(created.noteId))?.deleted_at).toBeNull();
      await undo(created.operationId);
      expect((await noteRow(created.noteId))?.deleted_at).not.toBeNull();
      // Gone from the timeline once undone.
      const keys = await allKeys(sales.actor, "notes", 50);
      expect(keys).not.toContain(`n:${created.noteId}`);
    });

    it("describes a note in the undo preview and on the audit page", async () => {
      const created = await engine.timeline.createNote(sales.actor, {
        subject: model.subject,
        recordId,
        body: "Para deshacer",
        mentions: [],
      });
      await engine.timeline.updateNote(sales.actor, created.noteId, {
        body: "Cambiada después",
        mentions: [],
      });
      const preview = await previewUndoForView(engine, sales.actor, created.operationId, context);
      expect(preview.status).toBe("ready");
      if (preview.status !== "ready") return;
      // A note the operation created goes away: named by its text (round 2, L02).
      expect(preview.items?.[0]).toMatchObject({
        title: "Se eliminará: Cambiada después",
        removed: true,
      });
      // The later edit is the overwrite warning, named by the note's text field.
      expect(preview.overwrites).toEqual([
        { title: "Cambiada después", fields: [es.timeline.note.text] },
      ]);
      const [entry] = await fixtureDb()<{ id: string }[]>`
        select id::text from app.core_audit_log
        where subject = ${NOTE_SUBJECT} and record_id = ${created.noteId}::uuid
        order by id desc limit 1
      `;
      const view = await auditEntryView(engine, manager.actor, entry?.id as string, context);
      expect(view?.subjectLabel).toBe(es.timeline.note.singular);
      expect(view?.changes).toEqual([
        expect.objectContaining({
          label: es.timeline.note.text,
          before: "Para deshacer",
          after: "Cambiada después",
        }),
      ]);
    });

    it("offers edit and delete to the author only while the window lasts, delete to admins", async () => {
      const own = await engine.timeline.createNote(sales.actor, {
        subject: model.subject,
        recordId,
        body: "Editable",
        mentions: [],
      });
      const entryOf = async (actor: Actor, now?: number) =>
        (
          await timelinePageView(
            engine,
            actor,
            { subject: model.subject, recordId, filter: "notes" },
            context,
            now,
          )
        ).entries.find((entry) => entry.note?.id === own.noteId)?.note;
      expect(await entryOf(sales.actor)).toMatchObject({
        canEdit: true,
        canDelete: true,
        body: "Editable",
      });
      expect(await entryOf(sales.actor, Date.now() + 16 * 60_000)).toMatchObject({
        canEdit: false,
        canDelete: false,
      });
      expect(await entryOf(manager.actor)).toMatchObject({ canEdit: false, canDelete: false });
      const forAdmin = await entryOf(admin.actor);
      expect(forAdmin).toMatchObject({ canEdit: false, canDelete: true });
      expect(forAdmin?.body).toBeUndefined();
    });

    it("renders hostile text as text with safe links only", async () => {
      const body = "<script>alert(1)</script> **x** https://example.com javascript:alert(1)";
      const own = await engine.timeline.createNote(sales.actor, {
        subject: model.subject,
        recordId,
        body,
        mentions: [],
      });
      const note = (
        await timelinePageView(
          engine,
          warehouse.actor,
          { subject: model.subject, recordId, filter: "notes" },
          context,
        )
      ).entries.find((entry) => entry.note?.id === own.noteId)?.note;
      expect(note?.segments).toEqual([
        { kind: "text", text: "<script>alert(1)</script> **x** " },
        { kind: "link", text: "https://example.com", href: "https://example.com/" },
        { kind: "text", text: " javascript:alert(1)" },
      ]);
    });
  });
});
