// The audit log page's server side (stage 2.7b; DIRECTRICES 2.4, 3.4, 5.4, 14.1, 14.2): the
// service lists, filters, reads one entry and exports CSV only for people holding `audit`, under
// RLS — an auditor without read on a model sees none of its entries, an entry id of such a model
// gives nothing (IDOR) —; the view labels and formats before → after and offers undo when the
// rules allow it; the CSV escapes values and refuses a bad query or a person without `audit`.
import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { auditCsvCells, auditCsvResponse, ownFieldLabels } from "@/core/audit/csv";
import { auditEntryView, auditHref, auditListView } from "@/core/audit/view";
import { closeDb, type Actor } from "@/core/db";
import { DataError } from "@/core/data/errors";
import { createEngine, type Engine } from "@/core/engine";
import { createMemoryModuleStateStore } from "@/core/modules";
import { PermissionError } from "@/core/permissions";
import { createViewContext } from "@/core/views/format";
import es from "@/messages/es.json";
import { createAllTypesModel, type AllTypesModel } from "@/tests/fixtures/models/all-types";
import {
  closeFixtureDb,
  createTestUser,
  deleteTestUsers,
  fixtureDb,
  insertKey,
  skipDb,
  type TestUser,
} from "@/tests/helpers/db";
import { parseCsv } from "@/e2e/helpers/csv";

vi.mock("next-intl/server", () => ({
  getLocale: async () => "es",
  getTranslations: async () => (key: string) => key,
}));

/** A translator over the real Spanish messages (ICU placeholders filled naively). */
function translate(key: string, params?: Record<string, string | number>): string {
  const found = key
    .split(".")
    .reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], es);
  if (typeof found !== "string") return key;
  return found
    .replace(/\{count, plural,[^}]*\{([^}]*)\}[^}]*\}[^}]*\}/g, (_, one: string) =>
      one.replace("#", String(params?.count ?? "")),
    )
    .replace(/\{(\w+)[^}]*\}/g, (_, name: string) => String(params?.[name] ?? `{${name}}`));
}

const context = createViewContext("es", translate);
const madridToday = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Madrid" }).format(new Date());

describe.skipIf(skipDb)("audit page service and view", () => {
  let model: AllTypesModel;
  let engine: Engine;
  let admin: TestUser;
  let manager: TestUser; // `audit` + `undo`, delete on the model, no read on core.user
  let sales: TestUser; // write on the model, `undo`, no `audit`
  let readonly: TestUser; // nothing
  let recordId: string;
  let managerOperation: string;
  let salesOperation: string;
  let userEntryId: string;

  const params = (query: string) => new URLSearchParams(query);
  const ofModel = () => `f[subject][in]=${model.subject}`;

  beforeAll(async () => {
    model = await createAllTypesModel(`t_au_${randomUUID().replace(/-/g, "").slice(0, 10)}`);
    engine = await createEngine([], {
      extraModels: [model.definition],
      moduleState: createMemoryModuleStateStore(),
    });
    [admin, manager, sales, readonly] = await Promise.all([
      createTestUser("admin"),
      createTestUser("manager"),
      createTestUser("sales"),
      createTestUser("readonly"),
    ]);
    [recordId] = (await model.seed([{ name: "Camiseta", price: 1250 }])) as [string];
    const first = await engine.records.save(manager.actor, model.subject, {
      id: recordId,
      values: { name: '=HYPERLINK("http://x","a")', price: 1599, stage: "sent" },
    });
    managerOperation = first.operationId as string;
    const second = await engine.records.save(sales.actor, model.subject, {
      id: recordId,
      values: { qty: 3 },
    });
    salesOperation = second.operationId as string;
    // An entry of core.user (the manager may not read users): a profile change by the admin.
    await engine.records.save(admin.actor, "core.user", {
      id: readonly.userId,
      values: { display_name: "Prueba readonly bis" },
    });
    const [row] = await fixtureDb()<{ id: string }[]>`
      select id::text from app.core_audit_log
      where subject = 'core.user' and record_id = ${readonly.userId}
      order by id desc limit 1
    `;
    userEntryId = row?.id as string;
  });

  afterAll(async () => {
    await model?.drop();
    await deleteTestUsers([admin, manager, sales, readonly].filter(Boolean));
    await closeFixtureDb();
    await closeDb();
  });

  it("lists entries newest first for an auditor, filtered by model, person and actor type", async () => {
    const all = await engine.audit.list(manager.actor, { filters: [] }, "strict");
    expect(all.total).toBeGreaterThan(0);
    const page = await engine.audit.list(
      manager.actor,
      {
        filters: [{ field: "subject", operator: "in", values: [model.subject] }],
      },
      "strict",
    );
    // The seed's insert (a system job, no operation), then the two saves.
    expect(page.total).toBe(3);
    expect(page.rows.map((row) => row.operationId)).toEqual([
      salesOperation,
      managerOperation,
      null,
    ]);
    expect(page.rows[2]).toMatchObject({ actorType: "system", action: "insert" });
    expect(page.rows[1]).toMatchObject({
      action: "update",
      actorType: "human",
      userId: manager.userId,
      kind: "save",
      status: "applied",
      title: '=HYPERLINK("http://x","a")',
    });

    const bySales = await engine.audit.list(manager.actor, {
      filters: [
        { field: "subject", operator: "in", values: [model.subject] },
        { field: "user", operator: "in", values: [sales.userId] },
        { field: "actor", operator: "in", values: ["human"] },
        { field: "kind", operator: "in", values: ["save"] },
      ],
    });
    expect(bySales.rows.map((row) => row.operationId)).toEqual([salesOperation]);
    const agents = await engine.audit.list(manager.actor, {
      filters: [
        { field: "subject", operator: "in", values: [model.subject] },
        { field: "actor", operator: "in", values: ["agent", "integration"] },
      ],
    });
    expect(agents.total).toBe(0);
    const oneOperation = await engine.audit.list(manager.actor, {
      filters: [{ field: "operation", operator: "eq", values: [managerOperation] }],
    });
    expect(oneOperation.total).toBe(1);
    const searched = await engine.audit.list(manager.actor, { q: "HYPERLINK", filters: [] });
    expect(searched.rows.map((row) => row.recordId)).toContain(recordId);
  });

  it("filters by the day in the company's time zone", async () => {
    const today = madridToday();
    const inRange = await engine.audit.list(manager.actor, {
      filters: [
        { field: "subject", operator: "in", values: [model.subject] },
        { field: "time", operator: "gte", values: [today] },
        { field: "time", operator: "lte", values: [today] },
      ],
    });
    expect(inRange.total).toBe(3);
    const before = await engine.audit.list(manager.actor, {
      filters: [
        { field: "subject", operator: "in", values: [model.subject] },
        { field: "time", operator: "lte", values: ["2020-01-01"] },
      ],
    });
    expect(before.total).toBe(0);
    await expect(
      engine.audit.list(manager.actor, {
        filters: [
          { field: "time", operator: "gte", values: ["2026-12-01"] },
          { field: "time", operator: "lte", values: ["2026-11-01"] },
        ],
      }),
    ).rejects.toBeInstanceOf(DataError);
  });

  it("refuses everyone without `audit`: sales, readonly, and any access key (14.1)", async () => {
    for (const actor of [sales.actor, readonly.actor]) {
      await expect(engine.audit.list(actor, {})).rejects.toBeInstanceOf(PermissionError);
      await expect(engine.audit.get(actor, userEntryId)).rejects.toBeInstanceOf(PermissionError);
      await expect(engine.audit.people(actor)).rejects.toBeInstanceOf(PermissionError);
    }
    const keyId = await insertKey(admin, "mcp", { models: { [model.subject]: "read" } });
    const agent: Actor = { kind: "agent", userId: admin.userId, keyId, keyName: "prueba" };
    await expect(engine.audit.list(agent, {})).rejects.toBeInstanceOf(PermissionError);
  });

  it("hides entries of models the auditor may not read: by filter and by id (IDOR)", async () => {
    const users = await engine.audit.list(manager.actor, {
      filters: [{ field: "subject", operator: "in", values: ["core.user"] }],
    });
    expect(users.total).toBe(0);
    expect(await engine.audit.get(manager.actor, userEntryId)).toBeNull();
    expect(await auditEntryView(engine, manager.actor, userEntryId, context)).toBeNull();
    // The admin reads it.
    const entry = await engine.audit.get(admin.actor, userEntryId);
    expect(entry).toMatchObject({ subject: "core.user", recordId: readonly.userId });
    expect(await engine.audit.get(manager.actor, "not-a-number")).toBeNull();
    expect(await engine.audit.get(manager.actor, "999999999999")).toBeNull();
  });

  it("shows before → after labelled and formatted, a link to the record and the undo", async () => {
    const page = await engine.audit.list(manager.actor, {
      filters: [{ field: "operation", operator: "eq", values: [managerOperation] }],
    });
    const id = page.rows[0]?.id as string;
    const view = await auditEntryView(engine, manager.actor, id, context);
    expect(view).toMatchObject({
      actorType: "human",
      actorTypeLabel: es.audit.actorTypes.human,
      actor: "Prueba manager",
      actionLabel: es.audit.actions.update,
      summary: es.operations.summary.updated,
      operationStatus: es.audit.statuses.applied,
      undoOperationId: managerOperation,
      // The fixture model has no record page.
      recordHref: null,
    });
    expect(view?.changes.map((change) => [change.name, change.before, change.after])).toEqual([
      ["name", "Camiseta", '=HYPERLINK("http://x","a")'],
      ["price", "12,50 €", "15,99 €"],
      ["stage", "", "test.fixture.sent"],
    ]);

    // A user's entry: the admin gets the link to the user's page.
    const userView = await auditEntryView(engine, admin.actor, userEntryId, context);
    expect(userView?.recordHref).toBe(`/settings/users/${readonly.userId}`);
    expect(userView?.changes).toEqual([
      expect.objectContaining({ label: es.models.core_user.fields.display_name }),
    ]);
  });

  it("builds the list view with choices and chips", async () => {
    const view = await auditListView(
      engine,
      manager.actor,
      params(`${ofModel()}&f[actor][in]=human&f[user][in]=${sales.userId}`),
      context,
    );
    expect(view.total).toBe(1);
    expect(view.rows[0]).toMatchObject({
      actor: "Prueba sales",
      subjectLabel: "test.fixture.singular",
    });
    expect(view.choices.actors.map((choice) => choice.value)).toEqual([
      "human",
      "agent",
      "integration",
      "system",
    ]);
    expect(view.choices.subjects.map((choice) => choice.value)).toContain(model.subject);
    expect(view.choices.subjects.map((choice) => choice.value)).not.toContain("core.user");
    expect(view.chips.map((chip) => chip.text)).toContain(`${es.audit.filters.user}: Prueba sales`);
    expect(auditHref("/settings/audit", view.query, "7")).toContain("entry=7");
  });

  it("exports the filter as CSV with formula values escaped, and refuses bad requests", async () => {
    const response = await auditCsvResponse(engine, manager.actor, params(ofModel()), context);
    expect(response.status).toBe(200);
    const text = await response.text();
    const [header, ...rows] = parseCsv(text);
    expect(header).toEqual(Object.values(es.audit.csv));
    expect(rows).toHaveLength(3);
    // Spanish: separated by ";" (J05). The fields column names only what the drawer would show
    // (no bookkeeping columns), by their labels.
    expect(text.split("\r\n")[0]).toContain(";");
    const column = (name: string) => header?.indexOf(name) ?? -1;
    const saved = rows.find((row) => row[column(es.audit.csv.actor)] === "Prueba manager");
    const label = (key: string) => context.label(model.definition.fields[key]?.label ?? key);
    expect(saved?.[column(es.audit.csv.fields)]?.split(", ").sort()).toEqual(
      ["name", "price", "stage"].map(label).sort(),
    );
    expect(text).toContain(`"'=HYPERLINK(""http://x"",""a"")"`);
    expect(text).not.toMatch(/(^|,)"?=HYPERLINK/m);

    const denied = await auditCsvResponse(engine, sales.actor, params(""), context);
    expect(denied.status).toBe(403);
    const bad = await auditCsvResponse(engine, manager.actor, params("f[role][in]=admin"), context);
    expect(bad.status).toBe(400);
    expect(await bad.text()).not.toContain("select");
  });

  it("names a note's and a custom field's columns as the drawer does, without bookkeeping", () => {
    expect(
      ownFieldLabels("core.note", ["subject", "record_id", "body", "mentions"], context),
    ).toEqual([es.timeline.note.text, es.timeline.note.mentions]);
    expect(
      ownFieldLabels("core.custom_field", ["subject", "key", "labels", "position"], context),
    ).toEqual([es.customFields.columns.key, es.customFields.columns.labels]);
    expect(ownFieldLabels("x.y", ["a"], context)).toEqual([]);
  });

  it("writes one CSV line per entry with labels in the active language", () => {
    const cells = auditCsvCells(
      {
        id: "1",
        createdAt: "2026-11-25T10:00:00.000Z",
        subject: "x.y",
        recordId: "r",
        action: "delete",
        actorType: "agent",
        userId: "u",
        keyName: "mi clave",
        operationId: null,
        changedFields: ["a", "b"],
        kind: null,
        summary: null,
        status: null,
        undone: false,
        title: null,
      },
      new Map([["u", "Ana"]]),
      "Modelo",
      ["a", "b"],
      context,
    );
    expect(cells).toEqual([
      // Local wall time of the CSV format (UTC without a language: auditCsvCells' default).
      "2026-11-25 10:00:00",
      es.audit.actorTypes.agent,
      "mi clave (de Ana)",
      "mi clave",
      es.operations.summary.deleted,
      "Modelo",
      "",
      "r",
      es.audit.actions.delete,
      "a, b",
    ]);
  });
});
