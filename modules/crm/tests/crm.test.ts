// The crm module against the local database (DIRECTRICES 8.1, 8.3, 14.1): its events with their
// payloads (through the record service, into the outbox of the write), the stage rules (lost
// reason, won and lost kinds, a stage in use), the contact rules (company of a person, e-mails,
// tax id), activities on a deal's contact, the soft-delete guard (delete level, undo of one's own
// creation), RLS on the stages (write and the capability), and the public API.
import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { closeDb, withActor, type Actor } from "@/core/db";
import { createEngine, type Engine } from "@/core/engine";
import { createMemoryOutbox, type MemoryOutbox } from "@/core/hooks";
import { createMemoryModuleStateStore } from "@/core/modules";
import { PermissionError } from "@/core/permissions";
import { RecordError } from "@/core/records";
import { createViewContext } from "@/core/views/format";
import { deleteRecordFromView, saveRecordFromForm } from "@/core/views/record-actions";
import {
  asSystem,
  closeFixtureDb,
  createTestUser,
  deleteTestUsers,
  insertKey,
  skipDb,
  type TestUser,
} from "@/tests/helpers/db";

import { crmApi } from "../api";
import { winsDeal } from "../events";
import { crm } from "../manifest";
import { myOverdueActivities, openDeals } from "../widgets";

const stages = {
  nuevo: "6a1f0000-0000-4000-8000-000000000001",
  propuesta: "6a1f0000-0000-4000-8000-000000000003",
  ganado: "6a1f0000-0000-4000-8000-000000000004",
  perdido: "6a1f0000-0000-4000-8000-000000000005",
};

describe("stage kinds (pure)", () => {
  it("win a deal only when it enters a won stage from another kind", () => {
    expect(winsDeal(null, "won")).toBe(true);
    expect(winsDeal("open", "won")).toBe(true);
    expect(winsDeal("lost", "won")).toBe(true);
    expect(winsDeal("won", "won")).toBe(false);
    expect(winsDeal("open", "lost")).toBe(false);
    expect(winsDeal("won", null)).toBe(false);
  });
});

describe.skipIf(skipDb)("crm module", () => {
  let engine: Engine;
  let outbox: MemoryOutbox;
  let admin: TestUser;
  let manager: TestUser;
  let sales: TestUser;
  let warehouse: TestUser;
  let readonly: TestUser;
  const tag = `crm-${randomUUID().slice(0, 8)}`;
  const created: { contacts: string[]; deals: string[]; activities: string[]; stages: string[] } = {
    contacts: [],
    deals: [],
    activities: [],
    stages: [],
  };

  const eventsOf = (operationId: string | null) =>
    outbox.records.filter(
      (record) =>
        record.event.startsWith("crm.") &&
        (record.payload as { operationId?: string }).operationId === operationId,
    );

  async function contact(actor: Actor, values: Record<string, unknown>) {
    const result = await engine.records.save(actor, "crm.contact", {
      values: { kind: "company", name: `${tag} empresa`, ...values },
    });
    created.contacts.push(result.record.id);
    return result;
  }

  async function deal(actor: Actor, values: Record<string, unknown>) {
    const result = await engine.records.save(actor, "crm.deal", {
      values: { title: `${tag} oportunidad`, stage: stages.nuevo, ...values },
    });
    created.deals.push(result.record.id);
    return result;
  }

  beforeAll(async () => {
    outbox = createMemoryOutbox();
    engine = await createEngine([crm], {
      moduleState: createMemoryModuleStateStore(),
      outbox,
    });
    [admin, manager, sales, warehouse, readonly] = await Promise.all([
      createTestUser("admin"),
      createTestUser("manager"),
      createTestUser("sales"),
      createTestUser("warehouse"),
      createTestUser("readonly"),
    ]);
  });

  afterAll(async () => {
    // Module rows of this run (system job; dependents first), then the people.
    await asSystem(async (tx) => {
      const ids = (list: string[]) => (list.length > 0 ? list : [randomUUID()]);
      await tx`delete from app.crm_activities where id in ${tx(ids(created.activities))}
        or deal_id in ${tx(ids(created.deals))} or contact_id in ${tx(ids(created.contacts))}`;
      await tx`delete from app.crm_deals where id in ${tx(ids(created.deals))}`;
      await tx`update app.crm_contacts set company_id = null where id in ${tx(ids(created.contacts))}`;
      await tx`delete from app.crm_contacts where id in ${tx(ids(created.contacts))}`;
      await tx`delete from app.crm_stages where id in ${tx(ids(created.stages))}`;
    });
    await deleteTestUsers([admin, manager, sales, warehouse, readonly].filter(Boolean));
    await closeFixtureDb();
    await closeDb();
  });

  describe("events", () => {
    it("emit crm.contact.created with the contact's id, kind and name", async () => {
      const result = await contact(sales.actor, { name: `${tag} Ferretería Norte` });
      expect(eventsOf(result.operationId)).toEqual([
        expect.objectContaining({
          event: "crm.contact.created",
          deliverable: true,
          payload: {
            contactId: result.record.id,
            kind: "company",
            name: `${tag} Ferretería Norte`,
            operationId: result.operationId,
          },
        }),
      ]);
      // An update is not a creation.
      const update = await engine.records.save(sales.actor, "crm.contact", {
        id: result.record.id,
        values: { city: "Valencia" },
      });
      expect(eventsOf(update.operationId)).toEqual([]);
    });

    it("emit crm.deal.stage_changed on create and on every move, crm.deal.won into a won stage", async () => {
      const company = await contact(sales.actor, {});
      const opened = await deal(sales.actor, {
        contact: company.record.id,
        expected_value: 1_250_050,
      });
      const dealId = opened.record.id;
      expect(eventsOf(opened.operationId).map((record) => record.payload)).toEqual([
        {
          dealId,
          fromStageId: null,
          toStageId: stages.nuevo,
          toKind: "open",
          operationId: opened.operationId,
        },
      ]);

      // A change that keeps the stage emits nothing.
      const renamed = await engine.records.save(sales.actor, "crm.deal", {
        id: dealId,
        values: { title: `${tag} renombrada` },
      });
      expect(eventsOf(renamed.operationId)).toEqual([]);

      const proposal = await engine.records.save(sales.actor, "crm.deal", {
        id: dealId,
        values: { stage: stages.propuesta },
      });
      expect(eventsOf(proposal.operationId).map((record) => record.event)).toEqual([
        "crm.deal.stage_changed",
      ]);

      const won = await engine.records.save(sales.actor, "crm.deal", {
        id: dealId,
        values: { stage: stages.ganado },
      });
      expect(eventsOf(won.operationId).map((record) => [record.event, record.payload])).toEqual([
        [
          "crm.deal.stage_changed",
          {
            dealId,
            fromStageId: stages.propuesta,
            toStageId: stages.ganado,
            toKind: "won",
            operationId: won.operationId,
          },
        ],
        [
          "crm.deal.won",
          {
            dealId,
            contactId: company.record.id,
            stageId: stages.ganado,
            expectedValue: 1_250_050,
            currency: "EUR",
            operationId: won.operationId,
          },
        ],
      ]);
      // The outbox rows were written in the write's own transaction (its context).
      for (const record of eventsOf(won.operationId)) {
        expect(record.context).toMatchObject({ operationId: won.operationId });
      }

      // Undo of the win moves the deal back: a stage change, never a second win.
      const preview = await engine.changes.previewUndo(sales.actor, won.operationId as string);
      const undone = await engine.changes.apply(
        sales.actor,
        preview.token as string,
        preview.count,
      );
      expect(eventsOf(undone.operationId).map((record) => record.event)).toEqual([
        "crm.deal.stage_changed",
      ]);
    });
  });

  describe("stage rules", () => {
    it("ask for a lost reason in a lost stage, under the lost reason field", async () => {
      const company = await contact(sales.actor, {});
      const open = await deal(sales.actor, { contact: company.record.id });
      const move = engine.records.save(sales.actor, "crm.deal", {
        id: open.record.id,
        values: { stage: stages.perdido },
      });
      await expect(move).rejects.toBeInstanceOf(RecordError);
      await expect(move).rejects.toMatchObject({
        code: "invalid",
        issues: [{ field: "lost_reason", messageKey: "crm.errors.lostReason" }],
      });
      // Blank is no reason either; a real one is.
      await expect(
        engine.records.save(sales.actor, "crm.deal", {
          id: open.record.id,
          values: { stage: stages.perdido, lost_reason: "   " },
        }),
      ).rejects.toMatchObject({ issues: [{ field: "lost_reason" }] });
      const lost = await engine.records.save(sales.actor, "crm.deal", {
        id: open.record.id,
        values: { stage: stages.perdido, lost_reason: "Eligió a otro proveedor" },
      });
      expect(lost.changed).toBe(true);
      // Once lost, the reason cannot be emptied while the deal stays there.
      await expect(
        engine.records.save(sales.actor, "crm.deal", {
          id: open.record.id,
          values: { lost_reason: null },
        }),
      ).rejects.toMatchObject({ issues: [{ messageKey: "crm.errors.lostReason" }] });
      // A new deal straight into a lost stage needs it too.
      await expect(
        deal(sales.actor, { contact: company.record.id, stage: stages.perdido }),
      ).rejects.toMatchObject({ issues: [{ field: "lost_reason" }] });
    });

    it("refuse a deleted stage for a deal, and deleting a stage that holds deals", async () => {
      const stage = await engine.records.save(manager.actor, "crm.stage", {
        values: { name: `${tag} etapa`, position: 60, kind: "open", color: "draft" },
      });
      created.stages.push(stage.record.id);
      const company = await contact(sales.actor, {});
      const held = await deal(sales.actor, { contact: company.record.id, stage: stage.record.id });

      await expect(
        engine.records.remove(manager.actor, "crm.stage", stage.record.id),
      ).rejects.toMatchObject({ issues: [{ messageKey: "crm.errors.stageInUse" }] });

      await engine.records.save(sales.actor, "crm.deal", {
        id: held.record.id,
        values: { stage: stages.nuevo },
      });
      await engine.records.remove(manager.actor, "crm.stage", stage.record.id);
      await expect(
        engine.records.save(sales.actor, "crm.deal", {
          id: held.record.id,
          values: { stage: stage.record.id },
        }),
      ).rejects.toMatchObject({
        issues: [{ field: "stage", messageKey: "crm.errors.stageInactive" }],
      });
    });

    it("let only people with the crm_pipeline capability and write manage stages (RLS)", async () => {
      // An admin's key with write on crm.stage but without the capability: RLS refuses.
      const keyId = await insertKey(admin, "mcp", { models: { "crm.stage": "write" } });
      const agent: Actor = { kind: "agent", userId: admin.userId, keyId, keyName: "prueba" };
      const insert = (actor: Actor) =>
        withActor(actor, async (tx) => {
          await tx`select app.operation_begin('save', 'crm.stage', '{}'::jsonb)`;
          await tx`insert into app.crm_stages (name, position, kind, color)
            values (${`${tag} rls`}, 70, 'open', 'draft')`;
          throw new Error("rolled back");
        });
      await expect(insert(agent)).rejects.toMatchObject({ code: "42501" });
      // The capability is not one keys may carry (manifest `keyAllowed`): still refused.
      const withCapability = await insertKey(admin, "mcp", {
        models: { "crm.stage": "write" },
        capabilities: { crm_pipeline: true },
      });
      await expect(
        insert({ kind: "agent", userId: admin.userId, keyId: withCapability, keyName: "prueba" }),
      ).rejects.toMatchObject({ code: "42501" });
      // The manager in person has both: the insert reaches the end (rolled back by the test).
      await expect(insert(manager.actor)).rejects.toThrow("rolled back");
      // Sales reads the stages and writes none.
      await expect(insert(sales.actor)).rejects.toMatchObject({ code: "42501" });
      const visible = await withActor(
        sales.actor,
        (tx) => tx`select id from app.crm_stages where id = ${stages.ganado}`,
      );
      expect(visible).toHaveLength(1);
    });
  });

  describe("contact rules", () => {
    it("let a person belong to an active company only, and only a person", async () => {
      const company = await contact(sales.actor, {});
      const person = await contact(sales.actor, {
        kind: "person",
        name: `${tag} Ana`,
        company: company.record.id,
      });
      expect(person.record.values.company_id).toBe(company.record.id);

      await expect(
        contact(sales.actor, { kind: "person", name: `${tag} Luis`, company: person.record.id }),
      ).rejects.toMatchObject({
        issues: [{ field: "company", messageKey: "crm.errors.companyKind" }],
      });
      await expect(
        contact(sales.actor, {
          kind: "company",
          name: `${tag} Filial`,
          company: company.record.id,
        }),
      ).rejects.toMatchObject({
        issues: [{ field: "company", messageKey: "crm.errors.companyOnlyPerson" }],
      });
    });

    it("check every e-mail address and the Spanish tax id", async () => {
      await expect(
        contact(sales.actor, { emails: ["bien@empresa.es", "mal-sin-arroba"] }),
      ).rejects.toMatchObject({
        issues: [{ field: "emails", messageKey: "crm.errors.emailsInvalid" }],
      });
      await expect(contact(sales.actor, { tax_id: "B12345678" })).rejects.toMatchObject({
        issues: [expect.objectContaining({ field: "tax_id" })],
      });
      const valid = await contact(sales.actor, { tax_id: "b-46.123.451" });
      expect(valid.record.values.tax_id).toBe("B46123451");
    });

    it("refuse an owner who may not read contacts", async () => {
      const keyless = await createTestUser("readonly");
      try {
        // readonly reads contacts: allowed; an inactive person is not.
        await expect(contact(sales.actor, { owner: keyless.userId })).resolves.toBeDefined();
        await asSystem(
          (tx) =>
            tx`update app.core_profiles set is_active = false where user_id = ${keyless.userId}`,
        );
        await expect(contact(sales.actor, { owner: keyless.userId })).rejects.toMatchObject({
          issues: [{ field: "owner", messageKey: "crm.errors.ownerInvalid" }],
        });
      } finally {
        await asSystem(
          (tx) =>
            tx`update app.crm_contacts set owner_id = null where owner_id = ${keyless.userId}`,
        );
        await deleteTestUsers([keyless]);
      }
    });
  });

  describe("forms and relation options", () => {
    // Keys come back as text: enough to tell which message a refusal carries.
    const context = createViewContext("es", (key) => key);
    const newContact = (values: Record<string, string>) => {
      const data = new FormData();
      data.set("__subject", "crm.contact");
      data.set("__id", "");
      for (const [key, value] of Object.entries(values)) data.set(key, value);
      return data;
    };

    it("create a record from a form with no id, refusing a role that may not create", async () => {
      const saved = await saveRecordFromForm(
        engine,
        sales.actor,
        newContact({ kind: "company", name: `${tag} Desde formulario`, emails: "a@b.es, c@d.es" }),
        context,
      );
      expect(saved).toMatchObject({ status: "saved", recordId: expect.any(String) });
      const recordId = (saved as { recordId: string }).recordId;
      created.contacts.push(recordId);
      const found = await engine.data.get(sales.actor, "crm.contact", recordId);
      expect(found?.record.values).toMatchObject({
        name: `${tag} Desde formulario`,
        emails: ["a@b.es", "c@d.es"],
      });

      // A wrong tax id comes back under its field; warehouse reads contacts but creates none.
      const wrong = await saveRecordFromForm(
        engine,
        sales.actor,
        newContact({ kind: "company", name: `${tag} NIF`, tax_id: "B12345678" }),
        context,
      );
      expect(wrong).toMatchObject({
        status: "error",
        fieldErrors: { tax_id: ["validation.invalidTaxId"] },
      });
      const denied = await saveRecordFromForm(
        engine,
        warehouse.actor,
        newContact({ kind: "company", name: `${tag} Almacén` }),
        context,
      );
      expect(denied).toMatchObject({ status: "error", formError: "errors.permissions.forbidden" });
    });

    it("offer a person's company among companies only, and owners among the model's people", async () => {
      const company = await contact(sales.actor, { name: `${tag} Opciones S.L.` });
      const person = await contact(sales.actor, { kind: "person", name: `${tag} Opciones Ana` });
      const options = await engine.data.relationOptions(sales.actor, "crm.contact");
      const companies = (options.get("company") ?? []).map((option) => option.value);
      expect(companies).toContain(company.record.id);
      expect(companies).not.toContain(person.record.id);
      const owners = (options.get("owner") ?? []).map((option) => option.value);
      expect(owners).toEqual(
        expect.arrayContaining([sales.userId, manager.userId, warehouse.userId]),
      );
      // Activities: warehouse may not read them, so is no assignee.
      const assignees = (
        (await engine.data.relationOptions(sales.actor, "crm.activity")).get("assigned_to") ?? []
      ).map((option) => option.value);
      expect(assignees).toContain(sales.userId);
      expect(assignees).not.toContain(warehouse.userId);
      // A deal's stage offers the stages; warehouse, who may not read deals, gets nothing.
      const stageOptions = (await engine.data.relationOptions(sales.actor, "crm.deal")).get(
        "stage",
      );
      expect(stageOptions?.map((option) => option.value)).toEqual(
        expect.arrayContaining(Object.values(stages)),
      );
      await expect(engine.data.relationOptions(warehouse.actor, "crm.deal")).rejects.toBeInstanceOf(
        PermissionError,
      );
    });
  });

  describe("activities", () => {
    it("are on the deal's contact too, and assigned to people who read activities", async () => {
      const company = await contact(sales.actor, {});
      const opened = await deal(sales.actor, { contact: company.record.id });
      const activity = await engine.records.save(sales.actor, "crm.activity", {
        values: {
          kind: "call",
          title: `${tag} llamada`,
          due_at: "2026-12-01T09:30:00Z",
          assigned_to: sales.userId,
          deal: opened.record.id,
        },
      });
      created.activities.push(activity.record.id);
      expect(activity.record.values.contact_id).toBe(company.record.id);
      expect(activity.record.values.due_at).toMatch(/^2026-12-01/);

      // The deal must belong to the activity's contact, on every write path (round 2, C top1):
      // another customer is refused under the deal; a person of the deal's company is fine.
      const other = await contact(sales.actor, { name: `${tag} otra empresa` });
      await expect(
        engine.records.save(sales.actor, "crm.activity", {
          values: {
            kind: "meeting",
            title: `${tag} reunión`,
            due_at: "2026-12-03T09:30:00Z",
            assigned_to: sales.userId,
            contact: other.record.id,
            deal: opened.record.id,
          },
        }),
      ).rejects.toMatchObject({
        issues: [{ field: "deal", messageKey: "crm.errors.dealOtherContact" }],
      });
      await expect(
        engine.records.save(sales.actor, "crm.activity", {
          id: activity.record.id,
          values: { contact: other.record.id },
        }),
      ).rejects.toMatchObject({
        issues: [{ field: "deal", messageKey: "crm.errors.dealOtherContact" }],
      });
      const person = await contact(sales.actor, {
        kind: "person",
        name: `${tag} persona`,
        company: company.record.id,
      });
      const withPerson = await engine.records.save(sales.actor, "crm.activity", {
        values: {
          kind: "meeting",
          title: `${tag} reunión con la persona`,
          due_at: "2026-12-03T09:30:00Z",
          assigned_to: sales.userId,
          contact: person.record.id,
          deal: opened.record.id,
        },
      });
      created.activities.push(withPerson.record.id);
      expect(withPerson.record.values.contact_id).toBe(person.record.id);

      // Warehouse may not read activities: not an assignee.
      await expect(
        engine.records.save(sales.actor, "crm.activity", {
          values: {
            kind: "task",
            title: `${tag} tarea`,
            due_at: "2026-12-01T09:30:00Z",
            assigned_to: warehouse.userId,
          },
        }),
      ).rejects.toMatchObject({
        issues: [{ field: "assigned_to", messageKey: "crm.errors.assigneeInvalid" }],
      });
    });
  });

  describe("soft-delete guard", () => {
    it("asks for the delete level to delete, even inside an operation", async () => {
      const company = await contact(sales.actor, {});
      // Sales writes contacts but may not delete them: not through the service…
      await expect(
        engine.records.remove(sales.actor, "crm.contact", company.record.id),
      ).rejects.toBeInstanceOf(PermissionError);
      // …nor straight in the database, inside an operation of its own.
      await expect(
        withActor(sales.actor, async (tx) => {
          await tx`select app.operation_begin('save', 'crm.contact', '{}'::jsonb)`;
          await tx`update app.crm_contacts set deleted_at = now() where id = ${company.record.id}`;
        }),
      ).rejects.toMatchObject({ code: "42501" });
      // The manager may.
      const removed = await engine.records.remove(manager.actor, "crm.contact", company.record.id);
      expect(removed.record.deleted).toBe(true);
    });

    it("lets whoever created a record take it back by undo, without the delete level", async () => {
      const company = await contact(sales.actor, { name: `${tag} deshacer` });
      const preview = await engine.changes.previewUndo(sales.actor, company.operationId as string);
      const result = await engine.changes.apply(
        sales.actor,
        preview.token as string,
        preview.count,
      );
      expect(result.status).toBe("applied");
      expect(await engine.data.get(sales.actor, "crm.contact", company.record.id)).toBeNull();
      // Bringing it back (an undo of the undo is not offered) would need delete: sales cannot.
      await expect(
        withActor(sales.actor, async (tx) => {
          await tx`select app.operation_begin('save', 'crm.contact', '{}'::jsonb)`;
          await tx`update app.crm_contacts set deleted_at = null where id = ${company.record.id}`;
        }),
      ).rejects.toMatchObject({ code: "42501" });
    });
  });

  describe("undo of someone else's creation", () => {
    /** As `actor`, the database part of an undo of `operationId`: cancel `recordId`. */
    const cancelInDatabase = (actor: Actor, operationId: string, recordId: string) =>
      withActor(actor, async (tx) => {
        await tx`select app.operation_begin('undo', 'crm.contact', '{}'::jsonb, ${operationId}::uuid)`;
        const rows = await tx`
          update app.crm_contacts set deleted_at = now() where id = ${recordId} returning 1
        `;
        if (rows.length !== 1) throw new Error("nothing written");
        throw new Error("rolled back");
      });

    it("needs the delete level: refused to sales, allowed to the manager", async () => {
      const created = await contact(admin.actor, { name: `${tag} del admin` });
      const operationId = created.operationId as string;
      // The database: sales, with undo and write, may not cancel the admin's creation…
      await expect(
        cancelInDatabase(sales.actor, operationId, created.record.id),
      ).rejects.toMatchObject({ code: "42501" });
      // …and the engine says so at the preview, with its reason (what the undo dialog shows).
      await expect(engine.changes.previewUndo(sales.actor, operationId)).rejects.toMatchObject({
        code: "undo_refused",
        params: { reason: "changes.undo.othersCreation", subject: "crm.contact" },
      });
      // The manager may delete contacts: the database lets it through, and so does the engine.
      await expect(cancelInDatabase(manager.actor, operationId, created.record.id)).rejects.toThrow(
        "rolled back",
      );
      const preview = await engine.changes.previewUndo(manager.actor, operationId);
      const result = await engine.changes.apply(
        manager.actor,
        preview.token as string,
        preview.count,
      );
      expect(result.status).toBe("applied");
    });

    it("takes the same person and the same key: another key, or none, is another actor", async () => {
      const keyId = await insertKey(sales, "mcp", {
        models: { "crm.contact": "write" },
        capabilities: { undo: true },
      });
      const agent: Actor = { kind: "agent", userId: sales.userId, keyId, keyName: "prueba" };
      const byPerson = await contact(sales.actor, { name: `${tag} en persona` });
      const byKey = await contact(agent, { name: `${tag} por clave` });

      // Sales through the key may not cancel what sales created in person, nor the reverse.
      await expect(
        cancelInDatabase(agent, byPerson.operationId as string, byPerson.record.id),
      ).rejects.toMatchObject({ code: "42501" });
      await expect(
        engine.changes.previewUndo(agent, byPerson.operationId as string),
      ).rejects.toMatchObject({ code: "undo_refused" });
      await expect(
        cancelInDatabase(sales.actor, byKey.operationId as string, byKey.record.id),
      ).rejects.toMatchObject({ code: "42501" });
      // Each one's own creation: allowed.
      await expect(
        cancelInDatabase(agent, byKey.operationId as string, byKey.record.id),
      ).rejects.toThrow("rolled back");
      await expect(
        cancelInDatabase(sales.actor, byPerson.operationId as string, byPerson.record.id),
      ).rejects.toThrow("rolled back");
    });
  });

  describe("people of a model", () => {
    it("are named only for models with a relation to people, and the guard's helper is private", async () => {
      const names = (subject: string) =>
        withActor(
          sales.actor,
          (tx) => tx`select user_id from app.subject_people(${subject}::text)`,
        );
      expect((await names("crm.contact")).length).toBeGreaterThan(0);
      // Everyone reads the company settings: no list of every user's name through them.
      expect(await names("core.settings")).toHaveLength(0);
      // Stages have no relation to people either.
      expect(await names("crm.stage")).toHaveLength(0);
      await expect(
        withActor(
          sales.actor,
          (tx) => tx`select app.crm_person_allowed('crm.contact', ${sales.userId}::uuid)`,
        ),
      ).rejects.toMatchObject({ code: "42501" });
    });
  });

  describe("dashboard widgets", () => {
    it("sum the open deals only (not won, lost or deleted), for readers of deals", async () => {
      const before = (await openDeals(sales.actor)) ?? { count: 0, value: 0 };
      const company = await contact(sales.actor, {});
      await deal(sales.actor, { contact: company.record.id, expected_value: 1_000_00 });
      await deal(sales.actor, { contact: company.record.id, stage: stages.propuesta });
      await deal(sales.actor, {
        contact: company.record.id,
        stage: stages.ganado,
        expected_value: 5_000_00,
      });
      const gone = await deal(sales.actor, { contact: company.record.id, expected_value: 7_00 });
      await engine.records.remove(manager.actor, "crm.deal", gone.record.id);
      // The same sums straight from the tables (other test files may add deals meanwhile, so
      // both are read now rather than compared with `before` alone).
      const widget = await openDeals(sales.actor);
      const [direct] = await asSystem(
        (tx) => tx<{ count: number; value: string }[]>`
          select count(*)::int as count, coalesce(sum(d.expected_value), 0)::text as value
          from app.crm_deals d join app.crm_stages s on s.id = d.stage_id
          where d.deleted_at is null and s.kind = 'open'
        `,
      );
      expect(widget).toEqual({ count: direct?.count, value: Number(direct?.value) });
      expect(widget?.count).toBeGreaterThanOrEqual(before.count + 2);
      expect(widget?.value).toBeGreaterThanOrEqual(before.value + 1_000_00);
      // Warehouse may not read deals: no widget data at all.
      expect(await openDeals(warehouse.actor)).toBeNull();
    });

    it("list the person's own overdue activities, oldest first, not done ones only", async () => {
      const now = new Date("2026-06-01T10:00:00Z");
      const activity = async (assignee: TestUser, title: string, due: string, done = false) => {
        const result = await engine.records.save(sales.actor, "crm.activity", {
          values: {
            kind: "task",
            title: `${tag} ${title}`,
            due_at: due,
            assigned_to: assignee.userId,
            done,
          },
        });
        created.activities.push(result.record.id);
      };
      await activity(manager, "más antigua", "2026-05-01T08:00:00Z");
      await activity(manager, "reciente", "2026-05-30T08:00:00Z");
      await activity(manager, "hecha", "2026-05-02T08:00:00Z", true);
      await activity(manager, "futura", "2026-06-02T08:00:00Z");
      await activity(sales, "de otra persona", "2026-05-01T08:00:00Z");
      const mine = await myOverdueActivities(manager.actor, now, 5);
      expect(mine?.items.map((item) => item.title)).toEqual([
        `${tag} más antigua`,
        `${tag} reciente`,
      ]);
      expect(mine?.count).toBe(2);
      expect((await myOverdueActivities(manager.actor, now, 1))?.items).toHaveLength(1);
      expect(await myOverdueActivities(warehouse.actor, now)).toBeNull();
    });
  });

  describe("delete from a record page", () => {
    const context = createViewContext("es", (key) => key);

    it("needs the delete level, soft-deletes in one operation, and is undone", async () => {
      const company = await contact(sales.actor, { name: `${tag} para eliminar` });
      const input = { subject: "crm.contact", id: company.record.id };
      expect(await deleteRecordFromView(engine, sales.actor, input, context)).toEqual({
        status: "error",
        message: "errors.permissions.forbidden",
      });
      expect(await deleteRecordFromView(engine, manager.actor, { subject: "x" }, context)).toEqual({
        status: "error",
        message: "views.errors.generic",
      });
      const deleted = await deleteRecordFromView(engine, manager.actor, input, context);
      expect(deleted).toMatchObject({ status: "deleted", operationId: expect.any(String) });
      expect(await engine.data.get(manager.actor, "crm.contact", company.record.id)).toBeNull();
      const operationId = (deleted as { operationId: string }).operationId;
      const preview = await engine.changes.previewUndo(manager.actor, operationId);
      await engine.changes.apply(manager.actor, preview.token as string, preview.count);
      expect(await engine.data.get(manager.actor, "crm.contact", company.record.id)).not.toBeNull();
    });
  });

  describe("public API", () => {
    it("gives a document what it needs of its customer, as the actor", async () => {
      const company = await contact(sales.actor, {
        name: `${tag} Suministros 100% Sur`,
        tax_id: "B46876546",
        emails: ["compras@sur.es", "otra@sur.es"],
        street: "Calle Mayor 1",
        postal_code: "46001",
        city: "Valencia",
        province: "Valencia",
        country: "España",
      });
      const id = company.record.id;
      expect(await crmApi.getContactSummary(warehouse.actor, id)).toEqual({
        id,
        kind: "company",
        name: `${tag} Suministros 100% Sur`,
        taxId: "B46876546",
        email: "compras@sur.es",
        address: {
          street: "Calle Mayor 1",
          postalCode: "46001",
          city: "Valencia",
          province: "Valencia",
          country: "España",
        },
      });
      expect(await crmApi.getContactSummary(warehouse.actor, randomUUID())).toBeNull();
      expect(await crmApi.getContactSummary(warehouse.actor, "1 or 1=1")).toBeNull();
      expect(await crmApi.contactExists(readonly.actor, id)).toBe(true);
      expect(await crmApi.contactExists(readonly.actor, "nope")).toBe(false);

      // Search by name or tax id, case-insensitive; "%" is a character, not a wildcard.
      const byName = await crmApi.searchContacts(sales.actor, `${tag} suministros 100%`);
      expect(byName.map((match) => match.id)).toEqual([id]);
      expect((await crmApi.searchContacts(sales.actor, "b46876546")).map((m) => m.id)).toContain(
        id,
      );
      expect(await crmApi.searchContacts(sales.actor, `${tag} 100%%`)).toEqual([]);
      expect(await crmApi.searchContacts(sales.actor, "   ")).toEqual([]);

      // Deleted contacts are gone for documents.
      await engine.records.remove(manager.actor, "crm.contact", id);
      expect(await crmApi.contactExists(sales.actor, id)).toBe(false);
    });

    it("finds contacts without accents, in any case, and by their phone digits (C01)", async () => {
      const person = await contact(sales.actor, {
        kind: "person",
        name: `${tag} Ana Martínez del Racó`,
        city: "Xàtiva",
        phones: ["+34 600 000 931"],
      });
      const id = person.record.id;
      const list = async (q: string) =>
        (await engine.data.list(sales.actor, "crm.contact", { q })).rows.map((row) => row.id);
      // Every surface people search with: the list (and REST/MCP `q`), the palette, the lookups.
      for (const q of [`${tag} ana martinez`, `${tag} ANA MARTINEZ DEL RACO`]) {
        expect(await list(q)).toContain(id);
      }
      // Every word, in any order, extra spaces ignored (round 2, P01); a word that is nowhere
      // finds nothing.
      for (const q of [`martinez  ana ${tag}`, `  ${tag}   raco ana `, `${tag} xativa ana`]) {
        expect(await list(q)).toContain(id);
      }
      expect(await list(`${tag} ana lopez`)).not.toContain(id);
      const reordered = await engine.data.searchTitles(
        sales.actor,
        "crm.contact",
        `racó ${tag}`,
        5,
      );
      expect(reordered.map((match) => match.id)).toEqual([id]);
      const lookupReordered = await crmApi.searchContacts(sales.actor, `martinez   ${tag} ana`);
      expect(lookupReordered.map((match) => match.id)).toEqual([id]);
      for (const q of ["600 000 931", "600000931", "+34 600 000 931", "0034600000931"]) {
        expect(await list(q)).toContain(id);
      }
      expect(await list("600 000 932")).not.toContain(id);
      const titles = await engine.data.searchTitles(
        sales.actor,
        "crm.contact",
        `${tag} ana marti`,
        5,
      );
      expect(titles.map((match) => match.id)).toEqual([id]);
      const lookup = await crmApi.searchContacts(sales.actor, `${tag} ana martinez`);
      expect(lookup.map((match) => match.id)).toEqual([id]);
      // Filters too: "contains" ignores accents.
      const filtered = await engine.data.list(sales.actor, "crm.contact", {
        q: tag,
        filters: [{ field: "city", operator: "contains", values: ["XATIVA"] }],
      });
      expect(filtered.rows.map((row) => row.id)).toEqual([id]);
    });

    it("refuses an actor without read on contacts", async () => {
      const keyId = await insertKey(admin, "rest", { models: {} });
      const integration: Actor = {
        kind: "integration",
        userId: admin.userId,
        keyId,
        keyName: "prueba",
      };
      await expect(crmApi.searchContacts(integration, "a")).rejects.toBeInstanceOf(PermissionError);
      await expect(crmApi.getContactSummary(integration, randomUUID())).rejects.toBeInstanceOf(
        PermissionError,
      );
      await expect(crmApi.contactExists(integration, randomUUID())).rejects.toBeInstanceOf(
        PermissionError,
      );
    });
  });
});
