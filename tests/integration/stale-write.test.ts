// The stale-write check (carried over from 3b): a save carries the version of the record the person
// saw; a record written meanwhile is refused with "changed meanwhile, reload" instead of silently
// overwriting a colleague's change — through the record service, the form's server logic and the
// pipeline board's move (a partial form). Undo keeps working (it writes without a version, and
// the next save needs the version after it), and the change-set engine flags the same version
// as "changed since loaded" instead of refusing. Also: planned changes of fields with their own
// column (a relation) are checked again at apply in stored form.
import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { closeDb } from "@/core/db";
import { createEngine, type Engine } from "@/core/engine";
import { createMemoryModuleStateStore } from "@/core/modules";
import { createViewContext } from "@/core/views/format";
import { applyUndoForView, saveRecordFromForm } from "@/core/views/record-actions";
import es from "@/messages/es.json";
import { crm } from "@/modules/crm/manifest";
import {
  asSystem,
  closeFixtureDb,
  createTestUser,
  deleteTestUsers,
  skipDb,
  type TestUser,
} from "@/tests/helpers/db";

const translate = (key: string) => {
  const found = key
    .split(".")
    .reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], es);
  return typeof found === "string" ? found : key;
};
const context = createViewContext("es", translate);

const stages = {
  nuevo: "6a1f0000-0000-4000-8000-000000000001",
  propuesta: "6a1f0000-0000-4000-8000-000000000003",
};

describe.skipIf(skipDb)("stale-write check", () => {
  let engine: Engine;
  let manager: TestUser;
  let sales: TestUser;
  const tag = `stale-${randomUUID().slice(0, 8)}`;
  const contacts: string[] = [];
  const deals: string[] = [];

  async function newContact(name = `${tag} empresa`) {
    const saved = await engine.records.save(manager.actor, "crm.contact", {
      values: { kind: "company", name },
    });
    contacts.push(saved.record.id);
    return saved.record;
  }

  const versionOf = async (subject: string, id: string) =>
    (await engine.data.get(manager.actor, subject, id))?.record.version as string;

  beforeAll(async () => {
    engine = await createEngine([crm], { moduleState: createMemoryModuleStateStore() });
    [manager, sales] = await Promise.all([createTestUser("manager"), createTestUser("sales")]);
  });

  afterAll(async () => {
    const ids = (list: string[]) => (list.length > 0 ? list : [randomUUID()]);
    await asSystem(async (tx) => {
      await tx`delete from app.crm_deals where id in ${tx(ids(deals))}`;
      await tx`delete from app.crm_contacts where id in ${tx(ids(contacts))}`;
    });
    await deleteTestUsers([manager, sales].filter(Boolean));
    await closeFixtureDb();
    await closeDb();
  });

  it("gives every record a version that changes with every write", async () => {
    const created = await newContact();
    const shown = await versionOf("crm.contact", created.id);
    expect(shown).toMatch(/^\d+$/);
    expect(created.version).toBe(shown);
    const saved = await engine.records.save(sales.actor, "crm.contact", {
      id: created.id,
      values: { city: "Valencia" },
      expectedVersion: shown,
    });
    expect(saved.changed).toBe(true);
    expect(saved.record.version).not.toBe(shown);
    expect(await versionOf("crm.contact", created.id)).toBe(saved.record.version);
  });

  it("refuses a save whose version is not the record's any more, and changes nothing", async () => {
    const created = await newContact();
    const seen = await versionOf("crm.contact", created.id);
    // A colleague saves first.
    await engine.records.save(manager.actor, "crm.contact", {
      id: created.id,
      values: { city: "Alicante" },
      expectedVersion: seen,
    });
    await expect(
      engine.records.save(sales.actor, "crm.contact", {
        id: created.id,
        values: { city: "Gandía" },
        expectedVersion: seen,
      }),
    ).rejects.toMatchObject({ code: "stale", messageKey: "errors.records.stale" });
    const after = await engine.data.get(manager.actor, "crm.contact", created.id);
    expect(after?.record.values.city).toBe("Alicante");
    // Without a version the last write wins (services that do not carry one).
    await engine.records.save(sales.actor, "crm.contact", {
      id: created.id,
      values: { city: "Gandía" },
    });
  });

  it("refuses it from the form, with the message to reload", async () => {
    const created = await newContact();
    const seen = await versionOf("crm.contact", created.id);
    await engine.records.save(manager.actor, "crm.contact", {
      id: created.id,
      values: { city: "Elche" },
    });
    const form = new FormData();
    form.set("__subject", "crm.contact");
    form.set("__id", created.id);
    form.set("__version", seen);
    form.set("__fields", "city");
    form.set("city", "Murcia");
    const state = await saveRecordFromForm(engine, sales.actor, form, context);
    // Who saved meanwhile is named (the form keeps the typed values and offers a reload, J06).
    expect(state).toEqual({ status: "error", stale: true, formError: es.views.form.staleBy });
    // With the version it shows now, the same save goes through and answers the new version.
    form.set("__version", await versionOf("crm.contact", created.id));
    const saved = await saveRecordFromForm(engine, sales.actor, form, context);
    expect(saved).toMatchObject({ status: "saved" });
    expect(saved.version).toBe(await versionOf("crm.contact", created.id));
    // A malformed version is ignored like none (the form of a new record has none).
    form.set("__version", "not-a-version");
    form.set("city", "Cartagena");
    expect(await saveRecordFromForm(engine, sales.actor, form, context)).toMatchObject({
      status: "saved",
    });
  });

  it("refuses a pipeline move of a deal changed meanwhile (a partial form)", async () => {
    const company = await newContact();
    const deal = await engine.records.save(sales.actor, "crm.deal", {
      values: { title: `${tag} oportunidad`, contact: company.id, stage: stages.nuevo },
    });
    deals.push(deal.record.id);
    const seen = deal.record.version as string;
    await engine.records.save(manager.actor, "crm.deal", {
      id: deal.record.id,
      values: { title: `${tag} oportunidad editada` },
    });
    const move = new FormData();
    move.set("__subject", "crm.deal");
    move.set("__id", deal.record.id);
    move.set("__fields", "stage");
    move.set("__version", seen);
    move.set("stage", stages.propuesta);
    expect(await saveRecordFromForm(engine, sales.actor, move, context)).toEqual({
      status: "error",
      stale: true,
      formError: es.views.form.staleBy,
    });
  });

  it("does not break undo: undo writes without a version, the next save needs the new one", async () => {
    const created = await newContact();
    const saved = await engine.records.save(manager.actor, "crm.contact", {
      id: created.id,
      values: { city: "Xàtiva" },
      expectedVersion: created.version as string,
    });
    const afterSave = saved.record.version as string;
    const preview = await engine.changes.previewUndo(manager.actor, saved.operationId as string);
    // The undo's view answers what it wrote with the new version: the page follows at once.
    const applied = await applyUndoForView(
      engine,
      manager.actor,
      { token: preview.token, count: preview.count },
      context,
    );
    const afterUndo = await versionOf("crm.contact", created.id);
    expect(afterUndo).not.toBe(afterSave);
    expect(applied).toMatchObject({
      status: "applied",
      records: [{ subject: "crm.contact", id: created.id, action: "restore", version: afterUndo }],
    });
    await expect(
      engine.records.save(manager.actor, "crm.contact", {
        id: created.id,
        values: { city: "Sueca" },
        expectedVersion: afterSave,
      }),
    ).rejects.toMatchObject({ code: "stale" });
    await engine.records.save(manager.actor, "crm.contact", {
      id: created.id,
      values: { city: "Sueca" },
      expectedVersion: afterUndo,
    });
  });

  it("is the same version the change-set engine flags as changed since loaded", async () => {
    const created = await newContact();
    const seen = created.version as string;
    await engine.records.save(manager.actor, "crm.contact", {
      id: created.id,
      values: { city: "Denia" },
    });
    const preview = await engine.changes.preview(manager.actor, {
      subject: "crm.contact",
      items: [
        { op: "update", id: created.id, patch: { province: "Alicante" }, expectedVersion: seen },
      ],
    });
    expect(preview.items[0]?.changedSinceLoaded).toBe(true);
    const fresh = await engine.changes.preview(manager.actor, {
      subject: "crm.contact",
      items: [
        {
          op: "update",
          id: created.id,
          patch: { province: "Alicante" },
          expectedVersion: await versionOf("crm.contact", created.id),
        },
      ],
    });
    expect(fresh.items[0]?.changedSinceLoaded).toBeUndefined();
  });

  it("applies planned changes of relation fields (own column) after checking them again", async () => {
    const company = await newContact();
    const other = await newContact(`${tag} otra`);
    const preview = await engine.changes.preview(manager.actor, {
      subject: "crm.deal",
      items: [
        {
          op: "create",
          values: { title: `${tag} desde cambios`, contact: company.id, stage: stages.nuevo },
        },
      ],
    });
    const created = await engine.changes.apply(manager.actor, preview.token as string, 1);
    expect(created.status).toBe("applied");
    const dealId = created.written[0]?.id as string;
    deals.push(dealId);
    const update = await engine.changes.preview(manager.actor, {
      subject: "crm.deal",
      items: [{ op: "update", id: dealId, patch: { contact: other.id } }],
    });
    expect((await engine.changes.apply(manager.actor, update.token as string, 1)).status).toBe(
      "applied",
    );
    const deal = await engine.data.get(manager.actor, "crm.deal", dealId);
    expect(deal?.record.values.contact).toBe(other.id);
  });
});
