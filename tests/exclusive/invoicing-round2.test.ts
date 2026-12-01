// User-testing round 2, task D1 (docs/qa/round-2/triage.md), against the local database: a draft
// invoice is deleted by its creator or by people who issue — never by another salesperson, never
// once issued — and what it billed of its order is left to invoice again (a restore that would
// bill twice is refused); the undo of "invoice from order" works, by the web and by the AI, and its
// preview names what goes away; a rectifying line is refused above what is left, saying how much;
// the order shows what is invoiced net of rectifications and each invoice's state; a payment
// without a reference is named by its invoice and amount; what "Create invoice" will bill.
// Exclusive: it issues invoices, which tests/integration/invoicing.test.ts counts on the shared
// series counters (its gap-free numbering check must not see these numbers).
import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { closeDb, withActor, type Actor } from "@/core/db";
import { createEngine, type Engine } from "@/core/engine";
import { createMemoryOutbox } from "@/core/hooks";
import { createMemoryModuleStateStore } from "@/core/modules";
import { RecordError } from "@/core/records";
import { createViewContext } from "@/core/views/format";
import { applyUndoForView, previewUndoForView } from "@/core/views/record-actions";
import coreEs from "@/messages/es.json";
import { modules } from "@/modules";
import { runRegisterPayment } from "@/modules/invoicing/commands/payments";
import es from "@/modules/invoicing/i18n/es.json";
import {
  createFromOrder,
  createRectifying,
  draftSummary,
  invoicedOfOrder,
  invoicedQuantities,
  invoicesOfOrder,
  issueInvoice,
  orderBillable,
  previewFromOrder,
  readInvoice,
  readLines,
} from "@/modules/invoicing/invoices";
import { saveLine as saveInvoiceLine } from "@/modules/invoicing/lines";
import { salesApi } from "@/modules/sales/api";
import { createDelivery, remainingOf, validateDelivery } from "@/modules/sales/deliveries";
import salesEs from "@/modules/sales/i18n/es.json";
import { saveLine } from "@/modules/sales/lines";
import { previewConfirm } from "@/modules/sales/orders";
import {
  asSystem,
  closeFixtureDb,
  createTestUser,
  deleteTestUsers,
  insertKey,
  resetInvoiceCounters,
  skipDb,
  type TestUser,
} from "@/tests/helpers/db";

const messages: Record<string, unknown> = { ...coreEs, invoicing: es, sales: salesEs };
const translate = (key: string, params?: Record<string, string | number>) => {
  const found = key
    .split(".")
    .reduce<unknown>(
      (node, part) => (node as Record<string, unknown> | undefined)?.[part],
      messages,
    );
  if (typeof found !== "string") return key;
  return found.replace(/\{(\w+)[^}]*\}/g, (_, name: string) => String(params?.[name] ?? name));
};
const context = createViewContext("es", translate);
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Madrid" }).format(new Date());
const INVOICE = "invoicing.invoice";

describe.skipIf(skipDb)("invoicing, round 2", () => {
  let engine: Engine;
  let admin: TestUser;
  let manager: TestUser;
  let salesUser: TestUser;
  let otherSales: TestUser;
  const tag = `r2-${randomUUID().slice(0, 8)}`;
  let customer: string;

  const head = (id: string, actor: Actor = manager.actor) =>
    withActor(actor, (tx) => readInvoice(tx, id));
  const invoiced = async (lineIds: readonly string[]) =>
    Object.fromEntries(await withActor(manager.actor, (tx) => invoicedQuantities(tx, lineIds)));

  /** A confirmed order of text lines (no stock), as the sales person. */
  async function confirmedOrder(
    lines: readonly { description: string; quantity: number; unitPrice: number }[],
  ): Promise<{ id: string; lineIds: string[] }> {
    const saved = await engine.records.save(salesUser.actor, "sales.order", {
      values: { customer },
    });
    const id = saved.record.id;
    for (const line of lines) {
      await saveLine(engine, salesUser.actor, {
        orderId: id,
        productId: null,
        description: line.description,
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        discount: 0,
        taxRateId: "iva21",
      });
    }
    const preview = await previewConfirm(engine, salesUser.actor, { orderId: id });
    await engine.changes.apply(salesUser.actor, preview.token as string, preview.count);
    const remaining = await withActor(salesUser.actor, (tx) => remainingOf(tx, id));
    return { id, lineIds: remaining.map((line) => line.orderLineId) };
  }

  beforeAll(async () => {
    engine = await createEngine(modules, {
      moduleState: createMemoryModuleStateStore(),
      outbox: createMemoryOutbox(),
    });
    [admin, manager, salesUser, otherSales] = await Promise.all([
      createTestUser("admin"),
      createTestUser("manager"),
      createTestUser("sales"),
      createTestUser("sales"),
    ]);
    const [row] = await asSystem(
      (tx) => tx<{ id: string }[]>`
        insert into app.crm_contacts (kind, name, tax_id, street, postal_code, city, country)
        values ('company', ${`${tag} Reformas Turia S.L.`}, 'B46111222', 'Calle Mayor 1',
          '03114', 'Alicante', 'España')
        returning id::text
      `,
    );
    customer = row?.id as string;
  });

  afterAll(async () => {
    await asSystem(async (tx) => {
      await tx`delete from app.invoicing_payments where invoice_id in
        (select id from app.invoicing_invoices where customer_id = ${customer}::uuid)`;
      await tx`delete from app.invoicing_invoice_lines where source_line_id is not null
        and invoice_id in
        (select id from app.invoicing_invoices where customer_id = ${customer}::uuid)`;
      await tx`delete from app.invoicing_invoice_lines where invoice_id in
        (select id from app.invoicing_invoices where customer_id = ${customer}::uuid)`;
      await tx`delete from app.invoicing_invoices
        where customer_id = ${customer}::uuid and kind = 'rectifying'`;
      await tx`delete from app.invoicing_invoices where customer_id = ${customer}::uuid`;
      await resetInvoiceCounters(tx);
      const orders = await tx<{ id: string }[]>`
        select id::text from app.sales_orders where customer_id = ${customer}::uuid`;
      const orderIds = orders.length > 0 ? orders.map((order) => order.id) : [randomUUID()];
      await tx`delete from app.sales_delivery_lines where delivery_id in
        (select id from app.sales_deliveries where order_id = any(${orderIds}::uuid[]))`;
      await tx`delete from app.sales_deliveries where order_id = any(${orderIds}::uuid[])`;
      await tx`delete from app.sales_order_lines where order_id = any(${orderIds}::uuid[])`;
      await tx`delete from app.sales_orders where id = any(${orderIds}::uuid[])`;
      await tx`delete from app.crm_contacts where id = ${customer}::uuid`;
    });
    await deleteTestUsers([admin, manager, salesUser, otherSales].filter(Boolean));
    await closeFixtureDb();
    await closeDb();
  });

  it("deletes a draft for its creator and for managers, freeing the order (L01, C02)", async () => {
    const order = await confirmedOrder([
      { description: "Camiseta reflectante", quantity: 6_000, unitPrice: 1_890 },
      { description: "Clavos de acero 50 mm", quantity: 3_250, unitPrice: 560 },
    ]);
    const first = await createFromOrder(engine, salesUser.actor, order.id);
    expect(await invoiced(order.lineIds)).toEqual({
      [order.lineIds[0] as string]: 6_000,
      [order.lineIds[1] as string]: 3_250,
    });

    // Another salesperson may not delete it (the database's guard, with its message).
    await expect(
      engine.records.remove(otherSales.actor, INVOICE, first.invoiceId),
    ).rejects.toMatchObject({ issues: [{ messageKey: "invoicing.errors.deleteOwn" }] });
    expect(await head(first.invoiceId)).not.toBeNull();

    // Its creator may: the order's quantities are left to invoice again.
    const removed = await engine.records.remove(salesUser.actor, INVOICE, first.invoiceId);
    expect(await head(first.invoiceId)).toBeNull();
    expect(await invoiced(order.lineIds)).toEqual({});
    expect(await withActor(manager.actor, (tx) => invoicesOfOrder(tx, order.id))).toEqual([]);

    // Invoiced again; bringing the deleted draft back would bill the order twice: refused.
    const second = await createFromOrder(engine, salesUser.actor, order.id);
    const undo = await engine.changes.previewUndo(salesUser.actor, removed.operationId);
    const result = await applyUndoForView(
      engine,
      salesUser.actor,
      { token: undo.token, count: undo.count },
      context,
    );
    expect(result).toEqual({
      status: "error",
      message: `No se ha deshecho nada: ${es.errors.restoreInvoiced}`,
    });
    expect(await head(first.invoiceId)).toBeNull();

    // A manager deletes anyone's draft; an issued invoice is never deleted.
    await engine.records.remove(manager.actor, INVOICE, second.invoiceId);
    expect(await invoiced(order.lineIds)).toEqual({});
    const third = await createFromOrder(engine, salesUser.actor, order.id);
    await issueInvoice(engine, manager.actor, { invoiceId: third.invoiceId });
    const refusal = await engine.records
      .remove(admin.actor, INVOICE, third.invoiceId)
      .catch((error: unknown) => error);
    expect(refusal).toBeInstanceOf(RecordError);
    expect(await head(third.invoiceId)).toMatchObject({ status: "issued" });
  });

  it("undoes an invoice made from an order, by the web and by the AI (L01, L02, C02)", async () => {
    const order = await confirmedOrder([
      { description: "Taco químico", quantity: 2_000, unitPrice: 1_250 },
      { description: "Escuadras 40 mm", quantity: 1_000, unitPrice: 690 },
    ]);
    // The salesperson's own undo (no `bulk` right): the preview names what goes away.
    const made = await createFromOrder(engine, salesUser.actor, order.id);
    const preview = await previewUndoForView(engine, salesUser.actor, made.operationId, context);
    expect(preview.status).toBe("ready");
    expect(preview.items?.map((item) => [item.title, item.removed, item.changes.length])).toEqual(
      expect.arrayContaining([
        [`Se eliminará: Factura ${made.reference}`, true, 0],
        ["Se eliminará: Línea de factura Taco químico", true, 0],
      ]),
    );
    const applied = await applyUndoForView(
      engine,
      salesUser.actor,
      { token: preview.token, count: preview.count },
      context,
    );
    expect(applied.status).toBe("applied");
    expect(await head(made.invoiceId)).toBeNull();
    expect(await invoiced(order.lineIds)).toEqual({});

    // The AI's draft (the module's change set through `apply`), undone through the AI's key.
    const keyId = await insertKey(admin, "mcp", {
      models: {
        [INVOICE]: "delete",
        "invoicing.invoice_line": "delete",
        "sales.order": "write",
        "sales.order_line": "read",
      },
      capabilities: { undo: true },
    });
    const agent: Actor = { kind: "agent", userId: admin.userId, keyId, keyName: "IA" };
    const fromOrder = await previewFromOrder(engine, agent, order.id);
    const created = await engine.changes.apply(
      agent,
      fromOrder.preview.token as string,
      fromOrder.preview.count,
    );
    expect(created.status).toBe("applied");
    const undo = await engine.changes.previewUndo(agent, created.operationId as string);
    const undone = await engine.changes.apply(agent, undo.token as string, undo.count);
    expect(undone).toMatchObject({ status: "applied", applied: 3, failed: [] });
    expect(await head(fromOrder.invoiceId)).toBeNull();
    expect(await invoiced(order.lineIds)).toEqual({});
  });

  it("refuses a rectifying line above what is left, saying how much (J03)", async () => {
    const order = await confirmedOrder([
      { description: "Alicate universal 180 mm", quantity: 2_000, unitPrice: 990 },
    ]);
    const made = await createFromOrder(engine, salesUser.actor, order.id);
    await issueInvoice(engine, manager.actor, { invoiceId: made.invoiceId });
    // A first return of one: issued.
    const first = await createRectifying(engine, manager.actor, {
      invoiceId: made.invoiceId,
      reason: "Devolución de 1 alicate (defectuoso)",
    });
    const [firstLine] = await withActor(manager.actor, (tx) => readLines(tx, first.invoiceId));
    await saveInvoiceLine(engine, manager.actor, {
      invoiceId: first.invoiceId,
      lineId: firstLine?.id as string,
      description: "Alicate universal 180 mm",
      quantity: -1_000,
      unitPrice: 990,
      discount: 0,
      taxRateId: "iva21",
    });
    await issueInvoice(engine, manager.actor, { invoiceId: first.invoiceId });
    // The reason is on the rectifying invoice itself.
    expect(await head(first.invoiceId)).toMatchObject({
      rectifyReason: "Devolución de 1 alicate (defectuoso)",
    });

    // The second offers the one left; asking for two is refused on the line, naming 1.
    const second = await createRectifying(engine, manager.actor, {
      invoiceId: made.invoiceId,
      reason: "Devolución del otro",
    });
    const [line] = await withActor(manager.actor, (tx) => readLines(tx, second.invoiceId));
    expect(line?.quantity).toBe(-1_000);
    await expect(
      saveInvoiceLine(engine, manager.actor, {
        invoiceId: second.invoiceId,
        lineId: line?.id as string,
        description: "Alicate universal 180 mm",
        quantity: -2_000,
        unitPrice: 990,
        discount: 0,
        taxRateId: "iva21",
      }),
    ).rejects.toMatchObject({
      issues: [
        {
          field: "quantity",
          messageKey: "invoicing.errors.overRectifiedLine",
          params: { left: 1 },
        },
      ],
    });
    await issueInvoice(engine, manager.actor, { invoiceId: second.invoiceId });

    // The order: invoiced net of the rectifications, and each invoice with its state.
    const net = await withActor(manager.actor, (tx) => invoicedOfOrder(tx, order.id));
    expect(Object.fromEntries(net)).toEqual({ [order.lineIds[0] as string]: 0 });
    // What is left to invoice stays on what was billed: a credited return is not billed again.
    expect(await invoiced(order.lineIds)).toEqual({ [order.lineIds[0] as string]: 2_000 });
    const links = await withActor(manager.actor, (tx) => invoicesOfOrder(tx, order.id));
    expect(links.map((link) => [link.reference, link.state])).toEqual([
      [(await head(made.invoiceId))?.reference, "cancelled"],
    ]);
  });

  it("names a payment without a reference by its invoice and amount (L07, J01)", async () => {
    const order = await confirmedOrder([
      { description: "Destornillador", quantity: 1_000, unitPrice: 7_000 },
    ]);
    const made = await createFromOrder(engine, salesUser.actor, order.id);
    await issueInvoice(engine, manager.actor, { invoiceId: made.invoiceId });
    const number = (await head(made.invoiceId))?.number as string;
    const paid = await runRegisterPayment(engine, manager.actor, context, {
      invoiceId: made.invoiceId,
      date: today,
      amount: "84,70",
      method: "card",
      reference: "",
      kind: "payment",
    });
    expect(paid.status).toBe("ok");
    const [row] = await asSystem(
      (tx) => tx<{ title: string }[]>`
        select title from app.invoicing_payments where invoice_id = ${made.invoiceId}::uuid
      `,
    );
    expect(row?.title).toBe(`${number} · 84,70 €`);
    // The audit log names the record by it, not by its id.
    const page = await engine.audit.list(admin.actor, {
      filters: [{ field: "subject", operator: "in", values: ["invoicing.payment"] }],
    });
    expect(page.rows.map((entry) => entry.title)).toContain(`${number} · 84,70 €`);
  });

  it("says what Create invoice will bill: delivered, or ordered with nothing delivered (C02)", async () => {
    const order = await confirmedOrder([
      { description: "Camiseta", quantity: 4_000, unitPrice: 1_890 },
      { description: "Guía práctica", quantity: 2_000, unitPrice: 1_990 },
    ]);
    const ordered = await orderBillable(salesApi, salesUser.actor, order.id);
    const before = draftSummary(ordered?.order as never, ordered?.lines ?? []);
    // 4 × 18,90 + 2 × 19,90 = 115,40 € base; 21 % = 24,23 €.
    expect(before).toEqual({
      delivered: false,
      lines: [
        { description: "Camiseta", quantity: 4_000, product: null },
        { description: "Guía práctica", quantity: 2_000, product: null },
      ],
      total: 13_963,
    });
    const created = await createDelivery(engine, salesUser.actor, {
      orderId: order.id,
      lines: [
        { orderLineId: order.lineIds[0] as string, quantity: 1_000 },
        { orderLineId: order.lineIds[1] as string, quantity: 0 },
      ],
    });
    await validateDelivery(engine, salesUser.actor, { deliveryId: created.deliveryId });
    const delivered = await orderBillable(salesApi, salesUser.actor, order.id);
    expect(draftSummary(delivered?.order as never, delivered?.lines ?? [])).toEqual({
      delivered: true,
      lines: [{ description: "Camiseta", quantity: 1_000, product: null }],
      total: 2_287,
    });
  });
});
