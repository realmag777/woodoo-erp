// The model engine against the local database through the pooler (DIRECTRICES 1.6, 1.9, 2.7):
// the generic data service (search, every filter family, sort with id tiebreak, pagination,
// page size cap, CSV of the current filter), and the generated adapter behind the record
// service and the change-set engine (create, update, soft delete, undo) for a model with every
// field type, plus `core.user`.
import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { closeDb, withActor } from "@/core/db";
import { DataError } from "@/core/data/errors";
import { createEngine, type Engine } from "@/core/engine";
import type { FormatContext } from "@/core/fields/registry";
import { createFormatters } from "@/core/i18n/format";
import { createMemoryModuleStateStore } from "@/core/modules";
import { PermissionError } from "@/core/permissions";
import { RecordError } from "@/core/records";
import { createAllTypesModel, type AllTypesModel } from "@/tests/fixtures/models/all-types";
import {
  asSystem,
  closeFixtureDb,
  createTestUser,
  deleteTestUsers,
  fixtureDb,
  skipDb,
  type TestUser,
} from "@/tests/helpers/db";

const context: FormatContext = {
  formatters: createFormatters("es"),
  label: (label) =>
    typeof label === "string" ? (label.split(".").at(-1) ?? label) : (label.es ?? ""),
  yes: "Sí",
  no: "No",
};

async function csvOf(
  engine: Engine,
  user: TestUser,
  subject: string,
  input: object,
): Promise<string> {
  let text = "";
  await engine.data.exportCsv(user.actor, subject, input, {
    context,
    write: (chunk) => void (text += chunk),
  });
  return text;
}

describe.skipIf(skipDb)("model engine", () => {
  let model: AllTypesModel;
  let engine: Engine;
  let admin: TestUser;
  let manager: TestUser;
  let sales: TestUser;
  let warehouse: TestUser;
  let readonly: TestUser;
  let ids: string[];
  const stages = ["draft", "sent", "cancelled"];

  beforeAll(async () => {
    model = await createAllTypesModel(`t_me_${randomUUID().replace(/-/g, "").slice(0, 10)}`);
    engine = await createEngine([], {
      extraModels: [model.definition],
      moduleState: createMemoryModuleStateStore(),
    });
    [admin, manager, sales, warehouse, readonly] = await Promise.all([
      createTestUser("admin"),
      createTestUser("manager"),
      createTestUser("sales"),
      createTestUser("warehouse"),
      createTestUser("readonly"),
    ]);
    // 30 rows; prices repeat every 5 rows so the id tiebreak decides their order.
    ids = await model.seed(
      Array.from({ length: 30 }, (_, i) => ({
        name: `Fila ${String(i + 1).padStart(2, "0")}`,
        notes: i === 4 ? "nota con 50% de descuento" : null,
        email: `fila${i + 1}@empresa.test`,
        qty: i / 2,
        price: (i % 5) * 1000,
        discount: i % 3 === 0 ? 21 : null,
        due: `2026-11-${String((i % 28) + 1).padStart(2, "0")}`,
        seen_at: new Date(Date.UTC(2026, 10, 1, i)),
        active: i % 2 === 0,
        stage: stages[i % 3],
        colors: i % 4 === 0 ? ["red", "blue"] : ["green"],
        owner: i === 0 ? admin.userId : null,
        labels: i < 3 ? ["vip"] : ["x"],
      })),
    );
  });

  afterAll(async () => {
    await model?.drop();
    await deleteTestUsers([admin, manager, sales, warehouse, readonly].filter(Boolean));
    await closeFixtureDb();
    await closeDb();
  });

  describe("data service: list", () => {
    it("pages with totals and the default sort", async () => {
      const page1 = await engine.data.list(manager.actor, model.subject, { pageSize: 25 });
      expect(page1.total).toBe(30);
      expect(page1.rows).toHaveLength(25);
      expect(page1.rows[0]?.title).toBe("Fila 01");
      const page2 = await engine.data.list(manager.actor, model.subject, { pageSize: 25, page: 2 });
      expect(page2.rows.map((r) => r.title)).toEqual([
        "Fila 26",
        "Fila 27",
        "Fila 28",
        "Fila 29",
        "Fila 30",
      ]);
      const beyond = await engine.data.list(manager.actor, model.subject, {
        pageSize: 25,
        page: 9,
      });
      expect(beyond).toMatchObject({ total: 30, rows: [] });
      // From a URL (lenient), a page past the end is the last page.
      const clamped = await engine.data.list(
        manager.actor,
        model.subject,
        { pageSize: 25, page: 999 },
        "lenient",
      );
      expect(clamped.query.page).toBe(2);
      expect(clamped.rows.map((r) => r.title)).toEqual([
        "Fila 26",
        "Fila 27",
        "Fila 28",
        "Fila 29",
        "Fila 30",
      ]);
    });

    it("caps the page size at 200 and refuses unknown filter and sort keys", async () => {
      await expect(
        engine.data.list(manager.actor, model.subject, { pageSize: 201 }),
      ).rejects.toBeInstanceOf(DataError);
      await expect(
        engine.data.list(manager.actor, model.subject, {
          filters: [{ field: "password", operator: "eq", values: ["x"] }],
        }),
      ).rejects.toBeInstanceOf(DataError);
      await expect(
        engine.data.list(manager.actor, model.subject, {
          sort: { field: "id; drop", direction: "asc" },
        }),
      ).rejects.toBeInstanceOf(DataError);
    });

    it("sorts with the id as tiebreak, so equal values never overlap pages", async () => {
      const all = await engine.data.list(manager.actor, model.subject, {
        sort: { field: "price", direction: "desc" },
        pageSize: 200,
      });
      const prices = all.rows.map((r) => r.values.price as number);
      expect(prices).toEqual([...prices].sort((a, b) => b - a));
      const top = all.rows.filter((r) => r.values.price === 4000).map((r) => r.id);
      expect(top).toEqual([...top].sort());
      const pages = [];
      for (let page = 1; page <= 6; page++) {
        const result = await engine.data.list(manager.actor, model.subject, {
          sort: { field: "price", direction: "desc" },
          pageSize: 5,
          page,
        });
        pages.push(...result.rows.map((r) => r.id));
      }
      expect(pages).toEqual(all.rows.map((r) => r.id));
    });

    it("searches the search fields, case-insensitive, with wildcards taken literally", async () => {
      // Every word anywhere, in any order (round 2, P01): "Fila 01", "Fila 10"–"Fila 19", "Fila 21".
      expect((await engine.data.list(manager.actor, model.subject, { q: "FILA 1" })).total).toBe(
        12,
      );
      expect((await engine.data.list(manager.actor, model.subject, { q: "1  fila" })).total).toBe(
        12,
      );
      expect((await engine.data.list(manager.actor, model.subject, { q: "fila7@" })).total).toBe(1);
      expect((await engine.data.list(manager.actor, model.subject, { q: "50%" })).total).toBe(1);
      expect((await engine.data.list(manager.actor, model.subject, { q: "%" })).total).toBe(1);
      expect((await engine.data.list(manager.actor, model.subject, { q: "zzz" })).total).toBe(0);
    });

    it.each([
      // Every word (round 2, P01): "Fila 01"–"Fila 09", "Fila 10", "Fila 20", "Fila 30".
      [{ field: "name", operator: "contains", values: ["fila 0"] }, 12],
      [{ field: "name", operator: "contains", values: ["fila0"] }, 0],
      [{ field: "name", operator: "eq", values: ["fila 03"] }, 1],
      [{ field: "name", operator: "starts", values: ["Fila 2"] }, 10],
      [{ field: "email", operator: "neq", values: ["fila1@empresa.test"] }, 29],
      [{ field: "qty", operator: "gte", values: ["10"] }, 10],
      [{ field: "price", operator: "lt", values: ["10"] }, 6],
      [{ field: "price", operator: "eq", values: ["40"] }, 6],
      [{ field: "discount", operator: "empty", values: [] }, 20],
      [{ field: "discount", operator: "not_empty", values: [] }, 10],
      [{ field: "due", operator: "lte", values: ["2026-11-05"] }, 7],
      [{ field: "seen_at", operator: "gte", values: ["2026-11-01T20:00:00Z"] }, 10],
      [{ field: "active", operator: "eq", values: ["true"] }, 15],
      [{ field: "stage", operator: "in", values: ["draft", "sent"] }, 20],
      [{ field: "stage", operator: "not_in", values: ["draft"] }, 20],
      [{ field: "colors", operator: "any", values: ["red"] }, 8],
      [{ field: "labels", operator: "any", values: ["vip"] }, 3],
      [{ field: "owner", operator: "not_empty", values: [] }, 1],
    ] as const)("filters %o", async (filter, expected) => {
      const result = await engine.data.list(manager.actor, model.subject, {
        filters: [filter],
        pageSize: 200,
      });
      expect(result.total).toBe(expected);
    });

    it("combines filters with AND", async () => {
      const result = await engine.data.list(manager.actor, model.subject, {
        filters: [
          { field: "stage", operator: "in", values: ["draft"] },
          { field: "active", operator: "eq", values: ["true"] },
        ],
      });
      // draft: i % 3 === 0; active: i % 2 === 0 → i % 6 === 0.
      expect(result.total).toBe(5);
    });

    it("resolves relation titles under RLS and returns canonical values", async () => {
      const result = await engine.data.list(manager.actor, model.subject, {
        filters: [{ field: "owner", operator: "not_empty", values: [] }],
      });
      const [row] = result.rows;
      expect(row?.values).toMatchObject({
        price: 0,
        qty: 0,
        due: "2026-11-01",
        seen_at: expect.stringMatching(/^2026-11-01T00:00:00/),
        colors: ["red", "blue"],
        owner: admin.userId,
      });
      // The manager may not read core.user, but names the people who work on this model
      // (app.subject_people: active, role reads it) — the admin is one.
      expect(result.relationTitles.get(admin.userId)).toBe("Prueba admin");
      const asAdmin = await engine.data.list(admin.actor, model.subject, {
        filters: [{ field: "owner", operator: "not_empty", values: [] }],
      });
      expect(asAdmin.relationTitles.get(admin.userId)).toBe("Prueba admin");
    });

    it("names no one outside the model's people: no title leaks", async () => {
      // The readonly role may not read the fixture model: its name is not the manager's to see.
      const [outsider] = await model.seed([{ name: "Fila ajena", owner: readonly.userId }]);
      const result = await engine.data.list(manager.actor, model.subject, {
        filters: [{ field: "owner", operator: "in", values: [readonly.userId] }],
      });
      expect(result.rows.map((row) => row.id)).toEqual([outsider]);
      expect(result.relationTitles.size).toBe(0);
      // The relation's options are the model's people, never the outsider.
      const options = (await engine.data.relationOptions(manager.actor, model.subject)).get(
        "owner",
      );
      expect(options?.map((option) => option.value)).toContain(admin.userId);
      expect(options?.map((option) => option.value)).not.toContain(readonly.userId);
      await asSystem((tx) => tx`delete from ${tx(model.table)} where id = ${outsider as string}`);
    });

    it("refuses a role without read", async () => {
      await expect(engine.data.list(readonly.actor, model.subject, {})).rejects.toBeInstanceOf(
        PermissionError,
      );
      await expect(
        engine.data.get(readonly.actor, model.subject, ids[0] as string),
      ).rejects.toBeInstanceOf(PermissionError);
    });
  });

  describe("data service: get and CSV", () => {
    it("gets one record, null for a bad or unknown id", async () => {
      const result = await engine.data.get(warehouse.actor, model.subject, ids[1] as string);
      expect(result?.record.title).toBe("Fila 02");
      expect(await engine.data.get(warehouse.actor, model.subject, randomUUID())).toBeNull();
      expect(await engine.data.get(warehouse.actor, model.subject, "1 or 1=1")).toBeNull();
    });

    it("exports the current filter and sort, with labels, escaped values and no other rows", async () => {
      await model.seed([
        { name: '=HYPERLINK("http://x")', price: -150, stage: "draft", email: "+evil@x.test" },
      ]);
      {
        const csv = await csvOf(engine, warehouse, model.subject, {
          filters: [{ field: "price", operator: "lt", values: ["0"] }],
        });
        const lines = csv.split("\r\n");
        expect(lines[0]?.startsWith("\uFEFFname,notes,email,phone,qty,price,discount")).toBe(true);
        expect(lines[1]).toContain(`"'=HYPERLINK(""http://x"")"`);
        expect(lines[1]).toContain("'+evil@x.test");
        expect(lines[1]).toContain(",-1.50,");
        expect(lines[1]).toContain(",draft,");
        expect(lines).toHaveLength(3);
        const all = await csvOf(engine, warehouse, model.subject, {
          sort: { field: "price", direction: "asc" },
        });
        expect(all.split("\r\n")).toHaveLength(33);
      }
    });

    it("refuses the export without read, and an invalid query, before writing anything", async () => {
      let written = "";
      const write = (chunk: string) => void (written += chunk);
      await expect(
        engine.data.exportCsv(readonly.actor, model.subject, {}, { context, write }),
      ).rejects.toBeInstanceOf(PermissionError);
      await expect(
        engine.data.exportCsv(
          manager.actor,
          model.subject,
          { sort: { field: "nope", direction: "asc" } },
          { context, write },
        ),
      ).rejects.toBeInstanceOf(DataError);
      expect(written).toBe("");
    });
  });

  describe("generated adapter behind the record service and the change engine", () => {
    it("creates, validates, updates and soft-deletes through one operation each", async () => {
      await expect(
        engine.records.save(sales.actor, model.subject, {
          values: { name: "", price: 1.5, stage: "nope", extra: 1 },
        }),
      ).rejects.toMatchObject({
        code: "invalid",
        issues: expect.arrayContaining([
          { field: "name", messageKey: "validation.required", params: {} },
          { field: "price", messageKey: "validation.tooManyDecimals", params: { scale: 2 } },
          { field: "stage", messageKey: "validation.invalidChoice", params: {} },
          { field: "extra", messageKey: "validation.notWritable" },
        ]),
      });
      await expect(
        engine.records.save(sales.actor, model.subject, { values: { email: "a@b.test" } }),
      ).rejects.toMatchObject({ issues: [{ field: "name", messageKey: "validation.required" }] });

      const created = await engine.records.save(sales.actor, model.subject, {
        values: {
          name: "  Nueva ",
          price: 1999,
          colors: ["red"],
          labels: ["a", "b"],
          due: "2026-12-01",
          seen_at: "2026-12-01T10:00:00Z",
          active: true,
          qty: 2.5,
        },
      });
      expect(created.record.values).toMatchObject({
        name: "Nueva",
        price: 1999,
        colors: ["red"],
        labels: ["a", "b"],
        due: "2026-12-01",
        active: true,
        qty: 2.5,
        deleted_at: null,
      });
      const id = created.record.id;

      // Same instant in another spelling: nothing changes, no operation.
      const same = await engine.records.save(sales.actor, model.subject, {
        id,
        values: { seen_at: "2026-12-01T11:00:00+01:00" },
      });
      expect(same).toMatchObject({ changed: false, operationId: null });

      const updated = await engine.records.save(sales.actor, model.subject, {
        id,
        values: { stage: "sent", colors: [] },
      });
      expect(updated.record.values).toMatchObject({ stage: "sent", colors: [] });

      await expect(engine.records.remove(sales.actor, model.subject, id)).rejects.toBeInstanceOf(
        PermissionError,
      );
      await engine.records.remove(manager.actor, model.subject, id);
      expect(await engine.data.get(manager.actor, model.subject, id)).toBeNull();

      const audit = await fixtureDb()<{ action: string }[]>`
        select action from app.core_audit_log where subject = ${model.subject} and record_id = ${id} order by id
      `;
      expect(audit.map((row) => row.action)).toEqual(["insert", "update", "update"]);
    });

    it("undoes a save: preview with before/after, apply restores the values", async () => {
      const id = ids[2] as string;
      const saved = await engine.records.save(manager.actor, model.subject, {
        id,
        values: { price: 777, labels: ["nuevo"] },
      });
      const preview = await engine.changes.previewUndo(manager.actor, saved.operationId as string);
      expect(preview.count).toBe(1);
      expect(preview.items[0]?.changes).toEqual(
        expect.arrayContaining([{ field: "price", before: 777, after: 2000 }]),
      );
      const result = await engine.changes.apply(
        manager.actor,
        preview.token as string,
        preview.count,
      );
      expect(result.status).toBe("applied");
      const after = await engine.data.get(manager.actor, model.subject, id);
      expect(after?.record.values).toMatchObject({ price: 2000, labels: ["vip"] });
    });

    it("cancels a create on undo (status cancelled where the model has it)", async () => {
      const created = await engine.records.save(manager.actor, model.subject, {
        values: { name: "Deshacer" },
      });
      const preview = await engine.changes.previewUndo(
        manager.actor,
        created.operationId as string,
      );
      await engine.changes.apply(manager.actor, preview.token as string, preview.count);
      const after = await engine.data.get(manager.actor, model.subject, created.record.id);
      expect(after?.record.values.stage).toBe("cancelled");
    });
  });

  describe("core.user", () => {
    it("lists profiles with their e-mail for the admin, and nothing for others", async () => {
      const list = await engine.data.list(admin.actor, "core.user", {
        filters: [{ field: "role", operator: "in", values: ["warehouse"] }],
        pageSize: 200,
      });
      const row = list.rows.find((r) => r.id === warehouse.userId);
      expect(row?.values).toMatchObject({
        display_name: "Prueba warehouse",
        email: `test-${warehouse.userId}@woodoo.test`,
        role: "warehouse",
        is_active: true,
      });
      for (const user of [manager, sales, warehouse, readonly]) {
        await expect(engine.data.list(user.actor, "core.user", {})).rejects.toBeInstanceOf(
          PermissionError,
        );
      }
      // A person sees their own e-mail, never another's.
      const [own] = await withActor(
        sales.actor,
        (tx) =>
          tx`select app.user_email(${sales.userId}) as email, app.user_email(${admin.userId}) as other`,
      );
      expect(own).toEqual({ email: `test-${sales.userId}@woodoo.test`, other: null });
    });

    it("saves a profile through the record service, audited as core.user; create and delete are off", async () => {
      const saved = await engine.records.save(admin.actor, "core.user", {
        id: readonly.userId,
        values: { role: "warehouse", display_name: "Lectora" },
      });
      expect(saved.record.values).toMatchObject({ role: "warehouse", display_name: "Lectora" });
      const [entry] = await fixtureDb()<{ subject: string; operation_id: string }[]>`
        select subject, operation_id from app.core_audit_log
        where table_name = 'app.core_profiles' and record_id = ${readonly.userId} and operation_id is not null
        order by id desc limit 1
      `;
      expect(entry).toEqual({ subject: "core.user", operation_id: saved.operationId });
      await expect(
        engine.records.save(admin.actor, "core.user", {
          id: readonly.userId,
          values: { email: "x@y.z" },
        }),
      ).rejects.toMatchObject({
        issues: [{ field: "email", messageKey: "validation.notWritable" }],
      });
      await expect(
        engine.records.save(admin.actor, "core.user", {
          values: { display_name: "Nadie", role: "sales", locale: "es" },
        }),
      ).rejects.toMatchObject({ code: "unsupported" });
      await expect(
        engine.records.remove(admin.actor, "core.user", readonly.userId),
      ).rejects.toBeInstanceOf(RecordError);

      const preview = await engine.changes.previewUndo(admin.actor, saved.operationId as string);
      await engine.changes.apply(admin.actor, preview.token as string, preview.count);
      const back = await engine.data.get(admin.actor, "core.user", readonly.userId);
      expect(back?.record.values).toMatchObject({
        role: "readonly",
        display_name: "Prueba readonly",
      });
    });
  });
});
