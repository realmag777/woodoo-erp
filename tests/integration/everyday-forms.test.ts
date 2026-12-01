// Everyday forms and the warehouse (user testing round 1, task C), against the real modules as the
// people of the demo roles: a duplicate value named on its field (P02); relation pickers in the
// target's order, narrowed by a sibling and searched without accents (C07, C08, C12); the stock
// moves' filter by source in words (task B review); whole units for products counted in "ud"
// (P01); goods in and out read "Entrada" / "Salida" (P); "Undo" only for who may undo, and the
// undo preview of a confirmed order in words (task B review); new records' starting values (P).
import { randomUUID } from "node:crypto";

import { createTranslator } from "next-intl";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { closeDb, withActor } from "@/core/db";
import { createEngine, type Engine } from "@/core/engine";
import { createMemoryOutbox } from "@/core/hooks";
import { createMemoryModuleStateStore } from "@/core/modules";
import { runModuleCommand } from "@/core/modules/commands";
import { RecordError } from "@/core/records";
import { createViewContext } from "@/core/views/format";
import { previewUndoForView, saveRecordFromForm, uniqueColumn } from "@/core/views/record-actions";
import { initialValue } from "@/core/views/record/initial-value";
import coreEs from "@/messages/es.json";
import { modules } from "@/modules";
import invEs from "@/modules/inventory/i18n/es.json";
import { adjustStock, readLevel } from "@/modules/inventory/stock";
import salesEs from "@/modules/sales/i18n/es.json";
import { createDelivery } from "@/modules/sales/deliveries";
import { saveLine } from "@/modules/sales/lines";
import { previewConfirm } from "@/modules/sales/orders";
import {
  asSystem,
  closeFixtureDb,
  createTestUser,
  deleteTestUsers,
  skipDb,
  type TestUser,
} from "@/tests/helpers/db";

const messages: Record<string, unknown> = { ...coreEs, inventory: invEs, sales: salesEs };
const icu = createTranslator({
  locale: "es",
  messages: messages as never,
  onError: () => {},
  getMessageFallback: ({ namespace, key }) => [namespace, key].filter(Boolean).join("."),
});
const context = createViewContext("es", (key, params) => icu(key as never, params as never));
const MAIN_WAREHOUSE = "7b1f0000-0000-4000-8000-000000000001";
const uuid = /[0-9a-f]{8}-[0-9a-f]{4}-/;

describe.skipIf(skipDb)("everyday forms and the warehouse", () => {
  let engine: Engine;
  let manager: TestUser;
  let seller: TestUser;
  let warehouse: TestUser;
  const tag = `efw-${randomUUID().slice(0, 8)}`;
  const contacts: string[] = [];
  const products: string[] = [];

  async function contact(name: string) {
    const [row] = await asSystem(
      (tx) => tx<{ id: string }[]>`
        insert into app.crm_contacts (kind, name, tax_id) values ('company', ${name}, 'B12345674')
        returning id::text
      `,
    );
    contacts.push((row as { id: string }).id);
    return (row as { id: string }).id;
  }

  async function product(name: string, stock: number, unit = "ud") {
    const [row] = await asSystem(
      (tx) => tx<{ id: string }[]>`
        insert into app.inventory_products (sku, name, kind, unit, sale_price, tax_rate_id)
        values (${`${tag}-${products.length + 1}`}, ${name}, 'product', ${unit}, 290, 'iva21')
        returning id::text
      `,
    );
    const id = (row as { id: string }).id;
    products.push(id);
    await asSystem(
      (tx) => tx`
        insert into app.inventory_stock_moves (product_id, warehouse_id, kind, quantity, reason)
        values (${id}::uuid, ${MAIN_WAREHOUSE}::uuid, 'in', ${stock}, 'Inicial')
      `,
    );
    return id;
  }

  /** A confirmed order of `quantity` thousandths of `productId`, as the salesperson. */
  async function confirmedOrder(productId: string, quantity: number) {
    const saved = await engine.records.save(seller.actor, "sales.order", {
      values: { customer: await contact(`${tag} cliente ${contacts.length + 1}`) },
    });
    await saveLine(engine, seller.actor, {
      orderId: saved.record.id,
      productId,
      description: `${tag} línea`,
      quantity,
      unitPrice: 290,
      discount: 0,
      taxRateId: "iva21",
    });
    const preview = await previewConfirm(engine, seller.actor, { orderId: saved.record.id });
    const applied = await engine.changes.apply(
      seller.actor,
      preview.token as string,
      preview.count,
    );
    return { order: saved.record, operationId: applied.operationId };
  }

  beforeAll(async () => {
    engine = await createEngine(modules, {
      moduleState: createMemoryModuleStateStore(),
      outbox: createMemoryOutbox(),
    });
    [manager, seller, warehouse] = await Promise.all([
      createTestUser("manager"),
      createTestUser("sales"),
      createTestUser("warehouse"),
    ]);
  });

  afterAll(async () => {
    const ids = (list: string[]) => (list.length > 0 ? list : [randomUUID()]);
    await asSystem(async (tx) => {
      await tx`delete from app.inventory_stock_moves where reverses_move_id is not null
        and product_id in ${tx(ids(products))}`;
      await tx`delete from app.inventory_stock_moves where product_id in ${tx(ids(products))}`;
      await tx`delete from app.sales_delivery_lines where delivery_id in
        (select d.id from app.sales_deliveries d join app.sales_orders o on o.id = d.order_id
          where o.customer_id = any(${ids(contacts)}::uuid[]))`;
      await tx`delete from app.sales_deliveries where order_id in
        (select id from app.sales_orders where customer_id = any(${ids(contacts)}::uuid[]))`;
      await tx`delete from app.sales_order_lines where order_id in
        (select id from app.sales_orders where customer_id = any(${ids(contacts)}::uuid[]))`;
      await tx`delete from app.sales_orders where customer_id = any(${ids(contacts)}::uuid[])`;
      await tx`delete from app.inventory_products where id in ${tx(ids(products))}`;
      await tx`delete from app.crm_deals where contact_id = any(${ids(contacts)}::uuid[])`;
      await tx`delete from app.crm_contacts where id in ${tx(ids(contacts))}`;
    });
    await deleteTestUsers([manager, seller, warehouse].filter(Boolean));
    await closeFixtureDb();
    await closeDb();
  });

  it("names the field of a duplicate value and keeps the save from wiping it (P02)", async () => {
    await product(`${tag} Taco químico`, 1);
    const form = new FormData();
    form.set("__subject", "inventory.product");
    form.set("__id", "");
    form.set("sku", `${tag}-1`.toUpperCase());
    form.set("name", `${tag} otro`);
    form.set("kind", "product");
    form.set("unit", "ud");
    form.set("sale_price", "6,95");
    const state = await saveRecordFromForm(engine, warehouse.actor, form, context);
    expect(state).toEqual({
      status: "error",
      fieldErrors: { sku: [coreEs.errors.records.duplicate] },
      formError: coreEs.errors.records.invalid,
    });
  });

  it("reads the one column of a unique index, not a pair (P02)", () => {
    const on = (columns: string) => `CREATE UNIQUE INDEX x ON app.t USING btree ${columns}`;
    expect(uniqueColumn(on("(lower(sku))"))).toBe("sku");
    expect(uniqueColumn(on("(lower((sku)::text))"))).toBe("sku");
    expect(uniqueColumn(on("(code) WHERE (deleted_at IS NULL)"))).toBe("code");
    expect(uniqueColumn(on("(number_year, number_seq)"))).toBeNull();
    expect(uniqueColumn("nonsense")).toBeNull();
  });

  it("starts a new product active, in units, with the company's general VAT (P)", async () => {
    const schema = await engine.resolver.getModelSchema("inventory.product", warehouse.actor);
    const start = (key: string) =>
      initialValue(schema.field(key) as never, [], warehouse.actor.userId);
    expect(start("active")).toBe(true);
    expect(start("kind")).toBe("product");
    expect(start("unit")).toBe("ud");
    expect(start("tax_rate")).toBe("iva21");
  });

  it("offers relations in the target's order, narrowed and searched (C07, C08, C12)", async () => {
    const benimaclet = await contact(`${tag} Ferretería El Racó`);
    const other = await contact(`${tag} Viveros La Huerta`);
    const stage = "6a1f0000-0000-4000-8000-000000000001";
    const deal = await engine.records.save(seller.actor, "crm.deal", {
      values: { title: `${tag} riego`, contact: benimaclet, stage },
    });
    await engine.records.save(seller.actor, "crm.deal", {
      values: { title: `${tag} tejado`, contact: other, stage },
    });

    // Stages in the pipeline's order, not by name.
    const dealOptions = await engine.data.relationOptions(seller.actor, "crm.deal");
    // The seeded stages only (other files add stages of their own meanwhile), in their order.
    const seededStages = [1, 2, 3, 4, 5].map((n) => `6a1f0000-0000-4000-8000-00000000000${n}`);
    const stages = (dealOptions.get("stage") ?? [])
      .filter((option) => seededStages.includes(option.value))
      .map((option) => option.label);
    expect(stages).toEqual(["Nuevo", "Calificado", "Propuesta", "Ganado", "Perdido"]);

    // An activity's deals carry their contact, which the form narrows by.
    const activity = await engine.data.relationOptions(seller.actor, "crm.activity");
    const mine = (activity.get("deal") ?? []).find((option) => option.value === deal.record.id);
    expect(mine?.group).toBe(benimaclet);

    // The server search of a picker: accents and case aside.
    const found = await engine.data.relationSearch(
      seller.actor,
      "crm.deal",
      "contact",
      `${tag} ferreteria el raco`,
    );
    expect(found.map((option) => option.value)).toEqual([benimaclet]);
    // People are searched by name too; an unknown or unreadable field offers nothing.
    expect(await engine.data.relationSearch(seller.actor, "crm.deal", "nope", "x")).toEqual([]);
    await expect(
      engine.data.relationSearch(warehouse.actor, "crm.deal", "contact", tag),
    ).rejects.toBeDefined();
  });

  it("filters stock moves by their source in words, goods in reading Entrada (P)", async () => {
    const plugs = await product(`${tag} Tacos de nailon`, 9);
    const { order } = await confirmedOrder(plugs, 2_000);
    const level = await withActor(warehouse.actor, (tx) => readLevel(tx, plugs));
    const received = await adjustStock(engine, warehouse.actor, {
      productId: plugs,
      mode: "delta",
      quantity: 50_000,
      reason: `${tag} llegada del proveedor`,
      expectedVersion: String(level.moves),
    });
    const list = (values: string[]) =>
      engine.data.list(warehouse.actor, "inventory.stock_move", {
        filters: [
          { field: "product", operator: "in", values: [plugs] },
          { field: "source_type", operator: "in", values },
        ],
      });
    const fromOrders = await list(["order"]);
    expect(fromOrders.rows.map((row) => row.values.kind)).toEqual(["reservation"]);
    expect(fromOrders.rows[0]?.values.source_id).toBe(order.id);
    const manual = await list(["none"]);
    expect(manual.rows.map((row) => row.id)).toContain(received.moveId);
    expect(manual.rows.find((row) => row.id === received.moveId)?.values.kind).toBe("in");
    expect(manual.rows.every((row) => row.values.source_id === null)).toBe(true);
  });

  it("refuses fractions of a product counted in units, not of one sold by weight (P01)", async () => {
    const screws = await product(`${tag} Destornillador plano`, 57);
    const seeds = await product(`${tag} Semillas`, 10, "kg");
    const saved = await engine.records.save(seller.actor, "sales.order", {
      values: { customer: await contact(`${tag} cliente fracciones`) },
    });
    const line = {
      orderId: saved.record.id,
      description: `${tag} línea`,
      quantity: 1_500,
      unitPrice: 290,
      discount: 0,
      taxRateId: "iva21",
    };
    await expect(saveLine(engine, seller.actor, { ...line, productId: screws })).rejects.toEqual(
      expect.objectContaining({
        issues: [{ field: "quantity", messageKey: "sales.errors.wholeUnits" }],
      }),
    );
    await expect(
      saveLine(engine, seller.actor, { ...line, productId: seeds }),
    ).resolves.toBeDefined();

    // A delivery note of a "ud" line delivers whole pieces only.
    const { order } = await confirmedOrder(screws, 3_000);
    const [orderLine] = await asSystem(
      (tx) => tx<{ id: string }[]>`
        select id::text from app.sales_order_lines where order_id = ${order.id}::uuid
      `,
    );
    const lineId = (orderLine as { id: string }).id;
    const refused = await createDelivery(engine, warehouse.actor, {
      orderId: order.id,
      lines: [{ orderLineId: lineId, quantity: 1_500 }],
    }).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(RecordError);
    expect((refused as RecordError).issues).toEqual([
      { field: lineId, messageKey: "sales.errors.wholeUnits" },
    ]);
    const made = await createDelivery(engine, warehouse.actor, {
      orderId: order.id,
      lines: [{ orderLineId: lineId, quantity: 1_000 }],
    });
    expect(made.number).toMatch(/^A\d{4}-\d{4}$/);
  });

  it("offers Undo of a confirmation only to who may undo it; its preview in words", async () => {
    const tool = await product(`${tag} Atornillador`, 10);
    const { order, operationId } = await confirmedOrder(tool, 2_000);
    // The salesperson confirms but may not undo the stock reservations; the manager may.
    expect(await engine.changes.mayUndo(seller.actor, operationId)).toBe(false);
    expect(await engine.changes.mayUndo(manager.actor, operationId)).toBe(true);
    expect(await engine.changes.mayUndo(manager.actor, randomUUID())).toBe(false);

    const view = await previewUndoForView(engine, manager.actor, operationId, context);
    expect(view.status).toBe("ready");
    const added = (view.items ?? []).filter((item) => item.added);
    expect(added.length).toBeGreaterThan(0);
    const rows = added.flatMap((item) => item.changes);
    expect(rows).toContainEqual({
      field: invEs.move.fields.sourceId,
      current: "",
      restored: `${salesEs.order.singular} ${order.values.number as string}`,
    });
    expect(rows.map((row) => row.field)).not.toContain(invEs.move.fields.sourceSubject);
    expect(rows.every((row) => row.restored !== "—" && row.restored !== "")).toBe(true);
    expect(JSON.stringify(view)).not.toMatch(uuid);
    expect(JSON.stringify(view)).not.toContain("sales.order");
  });

  it("answers a module command with whether its operation may be undone", async () => {
    const id = await product(`${tag} Martillo`, 5);
    const level = await withActor(warehouse.actor, (tx) => readLevel(tx, id));
    const result = await runModuleCommand(
      engine,
      modules,
      warehouse.actor,
      {
        module: "inventory",
        command: "adjustStock",
        input: {
          productId: id,
          mode: "delta",
          quantity: "2",
          reason: `${tag} recuento`,
          expectedVersion: String(level.moves),
        },
      },
      context,
    );
    expect(result).toMatchObject({ status: "ok", undoable: true });
  });
});
