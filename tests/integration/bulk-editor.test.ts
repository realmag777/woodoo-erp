// The bulk editor's server side (core/views/bulk/service.ts; DIRECTRICES 13.1–13.4) against the
// local database: a selection by filter resolved on the server, the preview's count equal to the
// applied count, a wrong count refused, records changed since loaded flagged (the version), excluded
// records with their reasons, the undo restoring every value, a partial batch with its report, the
// history, the rights (`bulk` and write; `visibleTo` columns), and the time of a 1000-record preview
// and apply (reported, not asserted tightly: a loaded machine is slower).
import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { closeDb, withActor } from "@/core/db";
import { createEngine, type Engine } from "@/core/engine";
import { createMemoryModuleStateStore } from "@/core/modules";
import { PermissionError } from "@/core/permissions/errors";
import {
  applyBulkForView,
  bulkHistoryForView,
  gridRowsForView,
  previewBulkForView,
} from "@/core/views/bulk/service";
import { createViewContext } from "@/core/views/format";
import en from "@/messages/en.json";
import es from "@/messages/es.json";
import { inventory } from "@/modules/inventory/manifest";
import invEn from "@/modules/inventory/i18n/en.json";
import invEs from "@/modules/inventory/i18n/es.json";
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

const translator =
  (messages: Record<string, unknown>) =>
  (key: string, params?: Record<string, string | number>) => {
    const found = key
      .split(".")
      .reduce<unknown>(
        (node, part) => (node as Record<string, unknown> | undefined)?.[part],
        messages,
      );
    if (typeof found !== "string") return key;
    return found.replace(/\{(\w+)[^}]*\}/g, (_, name: string) => String(params?.[name] ?? name));
  };
const context = createViewContext("es", translator({ ...es, inventory: invEs }));
const contextEn = createViewContext("en", translator({ ...en, inventory: invEn }));
const SUBJECT = "inventory.product";

describe.skipIf(skipDb)("bulk editor (server)", () => {
  let engine: Engine;
  let small: Engine;
  let warehouse: TestUser;
  let sales: TestUser;
  let manager: TestUser;
  const tag = `blk${randomUUID().slice(0, 6)}`;
  const categories: string[] = [];

  /** A category with `count` products at `price` cents; their ids in name order. */
  async function seed(count: number, price = 1000): Promise<{ category: string; ids: string[] }> {
    return asSystem(async (tx) => {
      const [category] = await tx<{ id: string }[]>`
        insert into app.inventory_categories (name) values (${`${tag} ${categories.length}`})
        returning id::text
      `;
      const id = (category as { id: string }).id;
      categories.push(id);
      const rows = await tx<{ id: string }[]>`
        insert into app.inventory_products (sku, name, category_id, kind, unit, sale_price, tax_rate_id)
        select ${`${tag}-${categories.length}-`} || lpad(n::text, 4, '0'),
          ${`${tag} producto`} || ' ' || lpad(n::text, 4, '0'), ${id}::uuid, 'product', 'ud',
          ${price}, 'iva21'
        from generate_series(1, ${count}) as n order by n
        returning id::text
      `;
      return { category: id, ids: rows.map((row) => row.id) };
    });
  }

  const byCategory = (category: string) => `f[category][in]=${category}`;
  const prices = async (ids: readonly string[]) =>
    (
      await fixtureDb()<{ id: string; sale_price: string }[]>`
        select id::text, sale_price::text from app.inventory_products where id in ${fixtureDb()(ids)}
      `
    ).map((row) => Number(row.sale_price));

  beforeAll(async () => {
    engine = await createEngine([inventory], { moduleState: createMemoryModuleStateStore() });
    small = await createEngine([inventory], {
      moduleState: createMemoryModuleStateStore(),
      batchSize: 2,
    });
    [warehouse, sales, manager] = await Promise.all([
      createTestUser("warehouse"),
      createTestUser("sales"),
      createTestUser("manager"),
    ]);
  });

  afterAll(async () => {
    await asSystem(async (tx) => {
      await tx`delete from app.inventory_products where name like ${`${tag}%`}`;
      await tx`delete from app.inventory_categories where name like ${`${tag}%`}`;
    });
    await deleteTestUsers([warehouse, sales, manager].filter(Boolean));
    await closeFixtureDb();
    await closeDb();
  });

  it("previews an operation on every record of a filter and applies exactly that count", async () => {
    const { category, ids } = await seed(60);
    const preview = await previewBulkForView(
      engine,
      warehouse.actor,
      {
        subject: SUBJECT,
        mode: "operation",
        selection: { kind: "filter", query: byCategory(category) },
        versions: {},
        operation: { op: "adjust", field: "sale_price", by: "percent", amount: 10 },
      },
      context,
    );
    expect(preview).toMatchObject({
      status: "ready",
      count: 60,
      changes: 60,
      changedSinceLoaded: 0,
    });
    expect(preview.records[0]?.changes[0]).toEqual({
      field: "sale_price",
      label: invEs.product.fields.sale_price,
      before: "10,00 €",
      after: "11,00 €",
      delta: "+1,00 €",
    });
    // A wrong count is refused, and the token stays usable for the right one (13.4).
    const wrong = await applyBulkForView(
      engine,
      warehouse.actor,
      { subject: SUBJECT, token: preview.token, count: 59 },
      context,
    );
    expect(wrong).toMatchObject({ status: "error", message: es.errors.changes.countMismatch });
    const applied = await applyBulkForView(
      engine,
      warehouse.actor,
      { subject: SUBJECT, token: preview.token, count: 60 },
      context,
    );
    expect(applied).toMatchObject({ status: "applied", applied: 60, batches: 1 });
    expect(applied.records).toHaveLength(60);
    expect(new Set(await prices(ids))).toEqual(new Set([1100]));
    // Used once.
    expect(
      await applyBulkForView(
        engine,
        warehouse.actor,
        { subject: SUBJECT, token: preview.token, count: 60 },
        context,
      ),
    ).toMatchObject({ status: "error" });

    // The undo restores every value.
    const undo = await engine.changes.previewUndo(warehouse.actor, applied.operationId as string);
    expect(undo.count).toBe(60);
    await engine.changes.apply(warehouse.actor, undo.token as string, 60);
    expect(new Set(await prices(ids))).toEqual(new Set([1000]));

    // The history shows it, undone, with its summary and count.
    const history = await bulkHistoryForView(engine, warehouse.actor, SUBJECT, 1, context);
    expect(history.rows.find((row) => row.id === applied.operationId)).toMatchObject({
      // What the operation did, not only which field (user testing L).
      summary: `${invEs.product.fields.sale_price} +10 %`,
      records: 60,
      statusKey: "undone",
      undoable: false,
      actorType: es.audit.actorTypes.human,
    });
  });

  it("flags records changed since loaded and excludes invalid ones with their reasons", async () => {
    const { ids } = await seed(3, 500);
    const [first, second, third] = ids as [string, string, string];
    const page = await gridRowsForView(engine, warehouse.actor, {
      subject: SUBJECT,
      query: `q=${tag}`,
      offset: 0,
    });
    const versions = Object.fromEntries(
      (page?.rows ?? []).filter((row) => ids.includes(row.id)).map((row) => [row.id, row.version]),
    );
    // A colleague changes the first one after the grid loaded it.
    await engine.records.save(manager.actor, SUBJECT, { id: first, values: { sale_price: 700 } });
    const preview = await previewBulkForView(
      engine,
      warehouse.actor,
      {
        subject: SUBJECT,
        mode: "edits",
        edits: [
          { id: first, version: versions[first] as string, values: { sale_price: 800 } },
          { id: second, version: versions[second] as string, values: { sale_price: -5 } },
          { id: third, version: versions[third] as string, values: { cost: 100 } },
        ],
      },
      context,
    );
    expect(preview).toMatchObject({ status: "ready", count: 2, changedSinceLoaded: 1 });
    expect(preview.records.find((record) => record.id === first)).toMatchObject({
      changedSinceLoaded: true,
      changes: [{ before: "7,00 €", after: "8,00 €" }],
    });
    expect(preview.excluded).toEqual([
      expect.objectContaining({
        id: second,
        reason: expect.stringContaining(invEs.product.fields.sale_price),
      }),
    ]);
  });

  it("reports a partial apply when a batch fails, and undoes what was applied", async () => {
    const { ids } = await seed(5, 2000);
    const preview = await previewBulkForView(
      small,
      warehouse.actor,
      {
        subject: SUBJECT,
        mode: "operation",
        selection: { kind: "ids", ids },
        versions: {},
        operation: { op: "set", field: "min_stock", value: 4 },
      },
      context,
    );
    expect(preview.count).toBe(5);
    // Between preview and apply the fourth product becomes a service (no minimum allowed).
    await asSystem(
      (tx) => tx`update app.inventory_products set kind = 'service' where id = ${ids[3] as string}`,
    );
    const applied = await applyBulkForView(
      small,
      warehouse.actor,
      { subject: SUBJECT, token: preview.token, count: 5 },
      context,
    );
    expect(applied).toMatchObject({ status: "partial", applied: 2, batches: 2, notAttempted: 1 });
    expect(applied.failed).toHaveLength(2);
    expect(applied.message).toBe("Aplicado en parte: 2 aplicados, 3 sin aplicar.");
    const undo = await small.changes.previewUndo(warehouse.actor, applied.operationId as string);
    expect(undo.count).toBe(2);
  });

  it("asks for the bulk right and write, refuses unknown fields and hidden ones", async () => {
    const { ids } = await seed(2);
    const operation = {
      subject: SUBJECT,
      mode: "operation" as const,
      selection: { kind: "ids" as const, ids },
      versions: {},
      operation: { op: "set" as const, field: "sale_price", value: 1 },
    };
    // Sales reads products, has no bulk right and does not see the cost.
    expect(await previewBulkForView(engine, sales.actor, operation, context)).toMatchObject({
      status: "error",
      message: es.errors.permissions.forbidden,
    });
    expect(
      await previewBulkForView(
        engine,
        warehouse.actor,
        { ...operation, operation: { op: "set", field: "available", value: 3 } },
        context,
      ),
    ).toMatchObject({ status: "error", message: es.views.bulk.errors.field });
    expect(
      await previewBulkForView(
        engine,
        warehouse.actor,
        { ...operation, operation: { op: "round", field: "active", ending: "99" } },
        context,
      ),
    ).toMatchObject({ status: "error", message: es.views.bulk.errors.field });
    expect(
      await previewBulkForView(engine, warehouse.actor, { nope: true }, context),
    ).toMatchObject({
      status: "error",
      message: es.views.errors.generic,
    });
    expect(
      await previewBulkForView(
        engine,
        warehouse.actor,
        {
          ...operation,
          operation: {
            op: "replace",
            field: "name",
            find: "zzz",
            replace: "y",
            caseSensitive: false,
          },
        },
        context,
      ),
    ).toMatchObject({ status: "empty", message: es.views.bulk.nothing });
    expect(await gridRowsForView(engine, warehouse.actor, { subject: SUBJECT })).toBeNull();
  });

  it("answers grid rows and history only where the bulk editor is allowed", async () => {
    await seed(2);
    const rows = (user: TestUser, subject: string) =>
      gridRowsForView(engine, user.actor, { subject, query: `q=${tag}`, offset: 0 });
    // Warehouse: bulk and write on products.
    expect((await rows(warehouse, SUBJECT))?.rows.length).toBeGreaterThan(0);
    // Sales reads products but has no `bulk`: no rows (nor their versions).
    expect(await rows(sales, SUBJECT)).toBeNull();
    // Categories have no bulk editor: refused even to people who may write them.
    expect(await rows(warehouse, "inventory.category")).toBeNull();
    expect(await rows(manager, "inventory.category")).toBeNull();
    await expect(
      bulkHistoryForView(engine, sales.actor, SUBJECT, 1, context),
    ).rejects.toBeInstanceOf(PermissionError);
    await expect(
      bulkHistoryForView(engine, manager.actor, "inventory.category", 1, context),
    ).rejects.toBeInstanceOf(PermissionError);
    const categories = await asSystem(
      (tx) => tx<{ id: string }[]>`select id::text from app.inventory_categories limit 1`,
    );
    expect(
      await previewBulkForView(
        engine,
        manager.actor,
        {
          subject: "inventory.category",
          mode: "operation",
          selection: { kind: "ids", ids: categories.map((row) => row.id) },
          versions: {},
          operation: { op: "set", field: "name", value: "x" },
        },
        context,
      ),
    ).toMatchObject({ status: "error", message: es.errors.permissions.forbidden });
    // The names behind bulk operations: for people with `bulk`, nothing for anyone else.
    const preview = await previewBulkForView(
      engine,
      warehouse.actor,
      {
        subject: SUBJECT,
        mode: "operation",
        selection: { kind: "filter", query: `q=${tag}` },
        versions: {},
        operation: { op: "set", field: "min_stock", value: 7 },
      },
      context,
    );
    const applied = await applyBulkForView(
      engine,
      warehouse.actor,
      { subject: SUBJECT, token: preview.token, count: preview.count },
      context,
    );
    const operationId = applied.operationId as string;
    const names = (user: TestUser) =>
      withActor(
        user.actor,
        (tx) => tx`select display_name from app.operation_people(${[operationId]}::uuid[])`,
      );
    expect(await names(warehouse)).toEqual([{ display_name: "Prueba warehouse" }]);
    expect(await names(sales)).toEqual([]);
  });

  it("refuses on the server every operation parameter the dialog would not offer", async () => {
    const { ids } = await seed(2, 1500);
    const run = (operation: Record<string, unknown>) =>
      previewBulkForView(
        engine,
        warehouse.actor,
        {
          subject: SUBJECT,
          mode: "operation",
          selection: { kind: "ids", ids },
          versions: {},
          operation,
        },
        context,
      );
    const copyRefused = { status: "error", message: es.views.bulk.errors.copy };
    const fieldRefused = { status: "error", message: es.views.bulk.errors.field };
    // A stock count is not a price (15 would become 0,15 €), a name is not a price.
    expect(await run({ op: "copy", from: "min_stock", to: "sale_price" })).toMatchObject(
      copyRefused,
    );
    expect(await run({ op: "copy", from: "name", to: "sale_price" })).toMatchObject(copyRefused);
    expect(await run({ op: "copy", from: "nope", to: "sale_price" })).toMatchObject(copyRefused);
    // A compatible copy (money into money) is previewed.
    expect(await run({ op: "copy", from: "sale_price", to: "cost" })).toMatchObject({
      status: "ready",
      count: 2,
    });
    // Each operation only on the fields that take it.
    expect(await run({ op: "round", field: "min_stock", ending: "99" })).toMatchObject(
      fieldRefused,
    );
    expect(await run({ op: "adjust", field: "name", by: "percent", amount: 10 })).toMatchObject(
      fieldRefused,
    );
    expect(
      await run({
        op: "replace",
        field: "min_stock",
        find: "1",
        replace: "2",
        caseSensitive: true,
      }),
    ).toMatchObject(fieldRefused);
    // A value of the wrong type is excluded by the model's own validation, with its reason.
    expect(await run({ op: "set", field: "sale_price", value: "mucho" })).toMatchObject({
      status: "empty",
      count: 0,
      excluded: [
        expect.objectContaining({
          reason: expect.stringContaining(invEs.product.fields.sale_price),
        }),
        expect.objectContaining({
          reason: expect.stringContaining(invEs.product.fields.sale_price),
        }),
      ],
    });
  });

  it("refuses a copy between incompatible custom fields of a model", async () => {
    let fixture: AllTypesModel | undefined;
    try {
      fixture = await createAllTypesModel(`t_blk_${randomUUID().replace(/-/g, "").slice(0, 8)}`);
      const model = fixture;
      await asSystem(
        (tx) => tx`
          insert into app.core_custom_fields (subject, key, type, labels)
          values (${model.subject}, 'c_count', 'number', '{"es":"Cuenta"}'),
            (${model.subject}, 'c_count2', 'number', '{"es":"Cuenta 2"}'),
            (${model.subject}, 'c_note', 'text', '{"es":"Nota"}')
        `,
      );
      const withFixture = await createEngine([], {
        moduleState: createMemoryModuleStateStore(),
        extraModels: [{ ...model.definition, bulkEditorPath: "/test/bulk" }],
      });
      const ids = await model.seed([
        { name: "Uno", custom: { c_count: 3, c_note: "a" } },
        { name: "Dos", custom: { c_count: 4, c_note: "b" } },
      ]);
      const run = (operation: Record<string, unknown>) =>
        previewBulkForView(
          withFixture,
          manager.actor,
          {
            subject: model.subject,
            mode: "operation",
            selection: { kind: "ids", ids },
            versions: {},
            operation,
          },
          context,
        );
      expect(await run({ op: "copy", from: "c_count", to: "c_note" })).toMatchObject({
        status: "error",
        message: es.views.bulk.errors.copy,
      });
      expect(await run({ op: "copy", from: "c_note", to: "c_count" })).toMatchObject({
        status: "error",
        message: es.views.bulk.errors.copy,
      });
      // A number into money is refused here too; a number into a number is fine.
      expect(await run({ op: "copy", from: "qty", to: "price" })).toMatchObject({
        status: "error",
        message: es.views.bulk.errors.copy,
      });
      expect(await run({ op: "copy", from: "c_count", to: "c_count2" })).toMatchObject({
        status: "ready",
        count: 2,
      });
    } finally {
      if (fixture) {
        const subject = fixture.subject;
        await asSystem((tx) => tx`delete from app.core_custom_fields where subject = ${subject}`);
        await fixture.drop();
      }
    }
  });

  it("leaves a price of 0 out of a rounding, with its reason", async () => {
    const { ids } = await seed(3, 1234);
    await asSystem(
      (tx) => tx`update app.inventory_products set sale_price = 0 where id = ${ids[0] as string}`,
    );
    const round = (selected: readonly string[]) =>
      previewBulkForView(
        engine,
        warehouse.actor,
        {
          subject: SUBJECT,
          mode: "operation",
          selection: { kind: "ids", ids: selected },
          versions: {},
          operation: { op: "round", field: "sale_price", ending: "99" },
        },
        context,
      );
    const preview = await round(ids);
    expect(preview).toMatchObject({ status: "ready", count: 2 });
    expect(preview.excluded).toEqual([
      { id: ids[0], title: expect.any(String), reason: es.views.bulk.excluded.zeroPrice },
    ]);
    // Only zero prices: nothing to apply, and the reason is still shown.
    expect(await round([ids[0] as string])).toMatchObject({
      status: "empty",
      count: 0,
      excluded: [{ id: ids[0], reason: es.views.bulk.excluded.zeroPrice }],
    });
  });

  it("refuses a second apply over records an earlier one changed, concurrent or not", async () => {
    const { ids } = await seed(4, 1000);
    const preview = (amount: number) =>
      previewBulkForView(
        engine,
        warehouse.actor,
        {
          subject: SUBJECT,
          mode: "operation",
          selection: { kind: "ids", ids },
          versions: {},
          operation: { op: "adjust", field: "sale_price", by: "percent", amount },
        },
        context,
      );
    const apply = (token: string | undefined) =>
      applyBulkForView(engine, warehouse.actor, { subject: SUBJECT, token, count: 4 }, context);
    const stale = { status: "error", message: es.views.bulk.errors.stale, refresh: true };

    // One after the other: the second preview's values are no longer the records' values.
    const first = await preview(10);
    const second = await preview(20);
    expect(await apply(first.token)).toMatchObject({ status: "applied", applied: 4 });
    expect(await apply(second.token)).toMatchObject(stale);
    expect(new Set(await prices(ids))).toEqual(new Set([1100]));
    // Its token is spent: a new preview starts from the current prices.
    expect(await apply(second.token)).toMatchObject({ status: "error", refresh: true });

    // At the same time: exactly one applies, the other is refused — never one over the other.
    const [a, b] = await Promise.all([preview(10), preview(50)]);
    const results = await Promise.all([apply(a.token), apply(b.token)]);
    expect(results.map((result) => result.status).sort()).toEqual(["applied", "error"]);
    expect(results.find((result) => result.status === "error")).toMatchObject(stale);
    const after = new Set(await prices(ids));
    expect(after.size).toBe(1);
    expect([1210, 1650]).toContain([...after][0]);
  });

  it("stores field keys in the summary and names them in each viewer's language", async () => {
    const { ids } = await seed(2, 900);
    const page = await gridRowsForView(engine, warehouse.actor, {
      subject: SUBJECT,
      query: `q=${tag}`,
      offset: 0,
    });
    const versionOf = (id: string) => page?.rows.find((row) => row.id === id)?.version ?? "0";
    const preview = await previewBulkForView(
      engine,
      warehouse.actor,
      {
        subject: SUBJECT,
        mode: "edits",
        edits: ids.map((id) => ({
          id,
          version: versionOf(id),
          values: { sale_price: 990, cost: 500 },
        })),
      },
      context,
    );
    const applied = await applyBulkForView(
      engine,
      warehouse.actor,
      { subject: SUBJECT, token: preview.token, count: 2 },
      context,
    );
    expect(applied.status).toBe("applied");
    const [stored] = await fixtureDb()<{ summary: unknown }[]>`
      select summary from app.core_operations where id = ${applied.operationId as string}
    `;
    // Keys only: no label of any language is stored.
    expect(stored?.summary).toEqual({ key: "views.bulk.summary", fields: ["sale_price", "cost"] });
    const rowIn = async (ctx: typeof context) =>
      (await bulkHistoryForView(engine, warehouse.actor, SUBJECT, 1, ctx)).rows.find(
        (row) => row.id === applied.operationId,
      );
    expect((await rowIn(context))?.summary).toBe(
      `Cambio masivo: ${invEs.product.fields.sale_price}, ${invEs.product.fields.cost}`,
    );
    expect((await rowIn(contextEn))?.summary).toBe(
      `Bulk change: ${invEn.product.fields.sale_price}, ${invEn.product.fields.cost}`,
    );
  });

  it("locks a batch's records without blocking stock moves that reference them", async () => {
    const { ids } = await seed(2, 1000);
    const adapter = engine.adapters.get(SUBJECT);
    if (!adapter) throw new Error("no product adapter");
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    let locked: () => void = () => undefined;
    const lockTaken = new Promise<void>((resolve) => (locked = resolve));
    // A batch holds its rows (the apply's read with lock) while a stock move is recorded.
    const batch = withActor(warehouse.actor, async (tx) => {
      await adapter.read(tx, ids, { lock: true });
      locked();
      await held;
    });
    await lockTaken;
    try {
      const started = performance.now();
      await asSystem(async (tx) => {
        await tx`set local lock_timeout = '2s'`;
        await tx`
          insert into app.inventory_stock_moves (product_id, warehouse_id, kind, quantity, reason)
          values (${ids[0] as string}, '7b1f0000-0000-4000-8000-000000000001', 'in', 1, ${tag})
        `;
      });
      // KEY SHARE (the move's foreign key) does not wait for NO KEY UPDATE.
      expect(performance.now() - started).toBeLessThan(2000);
    } finally {
      release();
      await batch;
      await asSystem(async (tx) => {
        await tx`delete from app.inventory_stock_moves where reason = ${tag}`;
      });
    }
  });

  it("keeps a 1000-record preview and apply responsive (measured)", async () => {
    const { category, ids } = await seed(1000, 1000);
    const started = performance.now();
    const preview = await previewBulkForView(
      engine,
      warehouse.actor,
      {
        subject: SUBJECT,
        mode: "operation",
        selection: { kind: "filter", query: byCategory(category) },
        versions: {},
        operation: { op: "round", field: "sale_price", ending: "99" },
      },
      context,
    );
    const previewed = performance.now();
    const applied = await applyBulkForView(
      engine,
      warehouse.actor,
      { subject: SUBJECT, token: preview.token, count: preview.count },
      context,
    );
    const done = performance.now();
    expect(preview.count).toBe(1000);
    expect(applied).toMatchObject({ status: "applied", applied: 1000, batches: 5 });
    expect(new Set(await prices(ids))).toEqual(new Set([1099]));
    // Reported in the task report; generous bounds so a loaded machine does not fail it.
    console.info(
      `bulk 1000: preview ${Math.round(previewed - started)} ms, apply ${Math.round(done - previewed)} ms`,
    );
    expect(previewed - started).toBeLessThan(15_000);
    expect(done - previewed).toBeLessThan(60_000);
  }, 120_000);
});
