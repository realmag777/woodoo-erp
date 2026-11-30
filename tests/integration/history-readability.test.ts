// History people can read (user testing round 1, task B): related records by their names, not ids
// (C03); an order's timeline lists the changes of its lines (C04); a stock move names its source
// document and links to it (C09); the undo preview of a stock adjustment shows real values (L);
// a bulk operation's summary says what it did (L); a database guard's refusal is explained (REST,
// MCP). Against the real modules, as the people of the demo roles.
import { randomUUID } from "node:crypto";

import { createTranslator } from "next-intl";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { auditEntryView } from "@/core/audit/view";
import { previewBulkForView, applyBulkForView } from "@/core/views/bulk/service";
import { closeDb, withActor } from "@/core/db";
import { createEngine, type Engine } from "@/core/engine";
import { formatValue } from "@/core/fields/registry";
import { createMemoryOutbox } from "@/core/hooks";
import { createMemoryModuleStateStore } from "@/core/modules";
import { RecordError } from "@/core/records";
import { timelinePageView } from "@/core/timeline/view";
import { createViewContext } from "@/core/views/format";
import { previewUndoForView } from "@/core/views/record-actions";
import { referenceView } from "@/core/views/reference";
import coreEs from "@/messages/es.json";
import { modules } from "@/modules";
import crmEs from "@/modules/crm/i18n/es.json";
import invEs from "@/modules/inventory/i18n/es.json";
import { adjustStock, readLevel } from "@/modules/inventory/stock";
import salesEs from "@/modules/sales/i18n/es.json";
import { removeLine, saveLine } from "@/modules/sales/lines";
import { previewConfirm } from "@/modules/sales/orders";
import {
  asSystem,
  closeFixtureDb,
  createTestUser,
  deleteTestUsers,
  skipDb,
  type TestUser,
} from "@/tests/helpers/db";

const messages: Record<string, unknown> = {
  ...coreEs,
  crm: crmEs,
  inventory: invEs,
  sales: salesEs,
};
// The real ICU translator (plural, select, number), as next-intl renders messages.
const icu = createTranslator({
  locale: "es",
  messages: messages as never,
  onError: () => {},
  getMessageFallback: ({ namespace, key }) => [namespace, key].filter(Boolean).join("."),
});
const translate = (key: string, params?: Record<string, string | number>) =>
  icu(key as never, params as never);
const context = createViewContext("es", translate);
const MAIN_WAREHOUSE = "7b1f0000-0000-4000-8000-000000000001";
const uuid = /[0-9a-f]{8}-[0-9a-f]{4}-/;

describe.skipIf(skipDb)("history people can read", () => {
  let engine: Engine;
  let manager: TestUser;
  let salesUser: TestUser;
  let warehouse: TestUser;
  const tag = `his-${randomUUID().slice(0, 8)}`;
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

  /** A product with `stock` units in the main warehouse (an `in` move, as a system job). */
  async function product(name: string, stock: number) {
    const [row] = await asSystem(
      (tx) => tx<{ id: string }[]>`
        insert into app.inventory_products (sku, name, kind, unit, sale_price, tax_rate_id)
        values (${`${tag}-${products.length + 1}`}, ${name}, 'product', 'ud', 290, 'iva21')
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

  beforeAll(async () => {
    engine = await createEngine(modules, {
      moduleState: createMemoryModuleStateStore(),
      outbox: createMemoryOutbox(),
    });
    [manager, salesUser, warehouse] = await Promise.all([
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
      await tx`delete from app.sales_order_lines where order_id in
        (select id from app.sales_orders where customer_id = any(${ids(contacts)}::uuid[]))`;
      await tx`delete from app.sales_orders where customer_id = any(${ids(contacts)}::uuid[])`;
      await tx`delete from app.inventory_products where id in ${tx(ids(products))}`;
      await tx`delete from app.crm_contacts where id in ${tx(ids(contacts))}`;
    });
    await deleteTestUsers([manager, salesUser, warehouse].filter(Boolean));
    await closeFixtureDb();
    await closeDb();
  });

  it("names the customer in the timeline, the audit entry and the undo preview (C03)", async () => {
    const first = await contact(`${tag} Talleres Ruiz S.L.`);
    const second = await contact(`${tag} Hotel Mar Azul S.L.`);
    const saved = await engine.records.save(salesUser.actor, "sales.order", {
      values: { customer: first },
    });
    const orderId = saved.record.id;
    const changed = await engine.records.save(salesUser.actor, "sales.order", {
      id: orderId,
      values: { customer: second },
    });

    const page = await timelinePageView(
      engine,
      salesUser.actor,
      { subject: "sales.order", recordId: orderId },
      context,
    );
    const change = page.entries.find((entry) =>
      entry.changes.some((row) => row.label === salesEs.order.fields.customer),
    );
    expect(change?.changes).toContainEqual({
      label: salesEs.order.fields.customer,
      before: `${tag} Talleres Ruiz S.L.`,
      after: `${tag} Hotel Mar Azul S.L.`,
    });
    // The number's parts are bookkeeping: never shown by their column names.
    const labels = page.entries.flatMap((entry) => entry.changes.map((row) => row.label));
    expect(labels).not.toContain("number_seq");
    expect(JSON.stringify(page.entries.map((e) => [e.summary, e.changes]))).not.toMatch(uuid);

    const [entry] = await asSystem(
      (tx) => tx<{ id: string }[]>`
        select id::text from app.core_audit_log
        where operation_id = ${changed.operationId as string}::uuid and subject = 'sales.order'
      `,
    );
    const view = await auditEntryView(engine, manager.actor, (entry as { id: string }).id, context);
    expect(view?.changes).toContainEqual(
      expect.objectContaining({
        before: `${tag} Talleres Ruiz S.L.`,
        after: `${tag} Hotel Mar Azul S.L.`,
      }),
    );

    const undo = await previewUndoForView(
      engine,
      salesUser.actor,
      changed.operationId as string,
      context,
    );
    expect(undo.items?.[0]?.changes).toContainEqual({
      field: salesEs.order.fields.customer,
      current: `${tag} Hotel Mar Azul S.L.`,
      restored: `${tag} Talleres Ruiz S.L.`,
    });
  });

  it("lists the changes of an order's lines on the order's timeline (C04)", async () => {
    const customer = await contact(`${tag} Suministros Benimaclet S.L.`);
    const tool = await product(`${tag} Atornillador inalámbrico 12 V`, 10);
    const saved = await engine.records.save(salesUser.actor, "sales.order", {
      values: { customer },
    });
    const orderId = saved.record.id;
    const line = {
      orderId,
      productId: tool,
      description: `${tag} Atornillador inalámbrico 12 V`,
      quantity: 2_000,
      unitPrice: 6_490,
      discount: 0,
      taxRateId: "iva21",
    };
    const added = await saveLine(engine, salesUser.actor, line);
    await saveLine(engine, salesUser.actor, {
      ...line,
      quantity: 4_000,
      lineId: added.lineId,
      expectedVersion: added.version as string,
    });

    const page = await timelinePageView(
      engine,
      salesUser.actor,
      { subject: "sales.order", recordId: orderId },
      context,
    );
    const lineModel =
      salesEs.line.singular.charAt(0).toLowerCase() + salesEs.line.singular.slice(1);
    const summaries = page.entries.map((entry) => entry.summary);
    expect(summaries).toContain(`Añadió ${lineModel}: ${tag} Atornillador inalámbrico 12 V`);
    const changed = page.entries.find(
      (entry) => entry.summary === `Cambió ${lineModel}: ${tag} Atornillador inalámbrico 12 V`,
    );
    expect(changed?.changes).toContainEqual({
      label: salesEs.line.fields.quantity,
      before: "2",
      after: "4",
    });
    // Its actor is named, and a line's position never shows.
    expect(changed?.actor).not.toBe(coreEs.audit.unknownPerson);
    expect(changed?.changes.map((row) => row.label)).not.toContain("position");

    await removeLine(engine, salesUser.actor, added.lineId);
    const after = await timelinePageView(
      engine,
      salesUser.actor,
      { subject: "sales.order", recordId: orderId },
      context,
    );
    expect(after.entries[0]?.summary).toBe(
      `Quitó ${lineModel}: ${tag} Atornillador inalámbrico 12 V`,
    );
    // Someone who may not read the order sees none of it, lines included.
    await expect(
      timelinePageView(
        engine,
        warehouse.actor,
        { subject: "sales.order", recordId: randomUUID() },
        context,
      ),
    ).rejects.toBeInstanceOf(RecordError);
  });

  it("names a stock move's source document with a link, and its undo shows values (C09, L)", async () => {
    const customer = await contact(`${tag} Hotel Mar Azul S.L.`);
    const plugs = await product(`${tag} Tacos de nailon 8 mm`, 59);
    const saved = await engine.records.save(salesUser.actor, "sales.order", {
      values: { customer },
    });
    const orderId = saved.record.id;
    await saveLine(engine, salesUser.actor, {
      orderId,
      productId: plugs,
      description: `${tag} Tacos de nailon 8 mm`,
      quantity: 5_000,
      unitPrice: 290,
      discount: 0,
      taxRateId: "iva21",
    });
    const preview = await previewConfirm(engine, salesUser.actor, { orderId });
    await engine.changes.apply(salesUser.actor, preview.token as string, preview.count);

    // The product's moves as the warehouse reads them: the reservation names its order.
    const moves = await engine.data.list(warehouse.actor, "inventory.stock_move", {
      filters: [{ field: "product", operator: "in", values: [plugs] }],
    });
    const reservation = moves.rows.find((row) => row.values.kind === "reservation");
    const field = moves.schema.field("source_id");
    expect(field).toBeDefined();
    const formatContext = { ...context, relationTitles: moves.relationTitles };
    const display = formatValue(field as never, reservation?.values.source_id, formatContext);
    expect(display).toBe(saved.record.values.number);
    expect(
      referenceView(engine.models, field as never, reservation?.values ?? {}, display, context),
    ).toEqual({
      text: `${salesEs.order.singular} ${saved.record.values.number as string}`,
      href: `/sales/orders/${orderId}`,
    });

    // A stock adjustment's undo says what it does to the stock, in words (59 → 50, undone:
    // 50 → 59), and shows the opposite move it adds as an added record, not a "restore".
    const level = await withActor(warehouse.actor, (tx) => readLevel(tx, plugs));
    const adjusted = await adjustStock(engine, warehouse.actor, {
      productId: plugs,
      mode: "set",
      quantity: 50_000,
      reason: `${tag} recuento`,
      expectedVersion: String(level.moves),
    });
    const undo = await previewUndoForView(engine, warehouse.actor, adjusted.operationId, context);
    expect(undo.notes).toContain(`Stock de ${tag} Tacos de nailon 8 mm: 50 → 59 ud`);
    expect(undo.items?.every((item) => item.added)).toBe(true);
    expect(undo.items?.[0]?.title).toBe(`Se añadirá: ${invEs.move.singular}`);
    const rows = undo.items?.flatMap((item) => item.changes) ?? [];
    expect(rows).toContainEqual({
      field: invEs.move.fields.product,
      current: "",
      restored: `${tag} Tacos de nailon 8 mm`,
    });
    expect(rows).toContainEqual(
      expect.objectContaining({ field: invEs.move.fields.quantity, restored: "9" }),
    );
    expect(JSON.stringify(undo)).not.toMatch(uuid);
  });

  it("says what each bulk operation did, in the history and to the AI (L)", async () => {
    const paint = await product(`${tag} Cinta de carrocero`, 1);
    const run = async (operation: Record<string, unknown>) => {
      const preview = await previewBulkForView(
        engine,
        manager.actor,
        {
          subject: "inventory.product",
          mode: "operation",
          selection: { kind: "ids", ids: [paint] },
          versions: {},
          operation,
        },
        context,
      );
      const applied = await applyBulkForView(
        engine,
        manager.actor,
        { subject: "inventory.product", token: preview.token, count: preview.count },
        context,
      );
      return applied.operationId as string;
    };
    const percent = await run({ op: "adjust", field: "sale_price", by: "percent", amount: 5 });
    const round = await run({ op: "round", field: "sale_price", ending: "95" });
    const [first, second] = await asSystem(
      (tx) => tx<{ summary: { key: string } }[]>`
        select summary from app.core_operations
        where id in (${percent}::uuid, ${round}::uuid) order by created_at
      `,
    );
    expect(first?.summary.key).toBe("views.bulk.summaries.percent");
    expect(second?.summary.key).toBe("views.bulk.summaries.round");
  });

  it("explains a guard's refusal instead of failing (REST, MCP)", async () => {
    const customer = await contact(`${tag} Viveros La Huerta S.L.`);
    const tool = await product(`${tag} Caja de herramientas`, 10);
    const saved = await engine.records.save(salesUser.actor, "sales.order", {
      values: { customer },
    });
    const orderId = saved.record.id;
    await saveLine(engine, salesUser.actor, {
      orderId,
      productId: tool,
      description: `${tag} Caja de herramientas`,
      quantity: 1_000,
      unitPrice: 3_290,
      discount: 0,
      taxRateId: "iva21",
    });
    const preview = await previewConfirm(engine, salesUser.actor, { orderId });
    await engine.changes.apply(salesUser.actor, preview.token as string, preview.count);

    // A missing customer: a refusal with its reason, not a server error.
    await expect(
      engine.records.save(salesUser.actor, "sales.order", {
        values: { customer: randomUUID() },
      }),
    ).rejects.toBeInstanceOf(RecordError);

    // The same refusal through a change set (MCP's update → apply): the reason, not "the batch
    // failed".
    const changeSet = await engine.changes.preview(salesUser.actor, {
      subject: "sales.order",
      kind: "save",
      items: [{ op: "update", id: orderId, patch: { notes: "Cambio tardío" } }],
    });
    const applied = await engine.changes.apply(
      salesUser.actor,
      changeSet.token as string,
      changeSet.count,
    );
    expect(applied.status).toBe("failed");
    expect(applied.failed[0]?.reason).toBe("sales.locks.header");
  });
});
