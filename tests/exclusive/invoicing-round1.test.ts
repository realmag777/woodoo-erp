// User-testing round 1, task A (docs/qa/round-1/triage.md), against the local database: an invoice
// from a partly delivered order bills what was delivered (then the rest, on a second invoice), the
// order's lines tab learns what is invoiced; VAT per rate rounded once, with invoices issued under
// the old rule kept as they were; drafts not owed; partly paid; a refund after a rectifying invoice
// on a paid invoice; several partial rectifications per line; rectifying for managers only; a
// confirmed order's header locked; the MCP list tool naming the allowed choice values. Exclusive:
// it issues invoices, which tests/integration/invoicing.test.ts counts on the shared series
// counters (its gap-free numbering check must not see these numbers).
import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { closeDb, withActor, type Actor } from "@/core/db";
import { createEngine, type Engine } from "@/core/engine";
import { createMemoryOutbox } from "@/core/hooks";
import { modelTools } from "@/core/mcp/model-tools";
import { createMemoryModuleStateStore } from "@/core/modules";
import { PermissionError } from "@/core/permissions";
import { beginOperation } from "@/core/records";
import { createViewContext } from "@/core/views/format";
import coreEs from "@/messages/es.json";
import { modules } from "@/modules";
import { runCreateFromOrder } from "@/modules/invoicing/commands/invoices";
import { runRegisterPayment } from "@/modules/invoicing/commands/payments";
import es from "@/modules/invoicing/i18n/es.json";
import {
  createFromOrder,
  createRectifying,
  issueInvoice,
  readInvoice,
  readLines,
} from "@/modules/invoicing/invoices";
import { removeLine, saveLine as saveInvoiceLine } from "@/modules/invoicing/lines";
import { createDelivery, remainingOf, validateDelivery } from "@/modules/sales/deliveries";
import salesEs from "@/modules/sales/i18n/es.json";
import { saveLine } from "@/modules/sales/lines";
import { cancelOrder, previewConfirm } from "@/modules/sales/orders";
import {
  asSystem,
  closeFixtureDb,
  createTestUser,
  deleteTestUsers,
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

describe.skipIf(skipDb)("invoicing, round 1", () => {
  let engine: Engine;
  let manager: TestUser;
  let salesUser: TestUser;
  let readonly: TestUser;
  const tag = `r1-${randomUUID().slice(0, 8)}`;
  let customer: string;
  let other: string;

  const head = (id: string, actor: Actor = manager.actor) =>
    withActor(actor, (tx) => readInvoice(tx, id));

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

  async function deliver(orderId: string, lines: { orderLineId: string; quantity: number }[]) {
    const created = await createDelivery(engine, salesUser.actor, { orderId, lines });
    await validateDelivery(engine, salesUser.actor, { deliveryId: created.deliveryId });
  }

  /** An issued manual invoice of the test customer, as the manager. */
  async function issued(
    lines: readonly { description: string; quantity: number; unitPrice: number }[],
  ): Promise<string> {
    const saved = await engine.records.save(manager.actor, INVOICE, { values: { customer } });
    for (const line of lines) {
      await saveInvoiceLine(engine, manager.actor, {
        invoiceId: saved.record.id,
        description: line.description,
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        discount: 0,
        taxRateId: "iva21",
      });
    }
    await issueInvoice(engine, manager.actor, { invoiceId: saved.record.id });
    return saved.record.id;
  }

  const pay = (invoiceId: string, amount: string, kind: "payment" | "refund" = "payment") =>
    runRegisterPayment(engine, manager.actor, context, {
      invoiceId,
      date: today,
      amount,
      method: "card",
      reference: "",
      kind,
    });

  beforeAll(async () => {
    engine = await createEngine(modules, {
      moduleState: createMemoryModuleStateStore(),
      outbox: createMemoryOutbox(),
    });
    [manager, salesUser, readonly] = await Promise.all([
      createTestUser("manager"),
      createTestUser("sales"),
      createTestUser("readonly"),
    ]);
    const rows = await asSystem(
      (tx) => tx<{ id: string }[]>`
        insert into app.crm_contacts (kind, name, tax_id, street, postal_code, city, province,
          country)
        values ('company', ${`${tag} Instalaciones Sagunto S.L.`}, 'B46765432',
            'Avenida del Mediterráneo 77', '46520', 'Puerto de Sagunto', 'Valencia', 'España'),
          ('company', ${`${tag} Viveros La Huerta S.L.`}, null, null, null, null, null, null)
        returning id::text
      `,
    );
    customer = rows[0]?.id as string;
    other = rows[1]?.id as string;
  });

  afterAll(async () => {
    await asSystem(async (tx) => {
      const ids = [customer, other];
      await tx`delete from app.invoicing_payments where invoice_id in
        (select id from app.invoicing_invoices where customer_id = any(${ids}::uuid[]))`;
      await tx`delete from app.invoicing_invoice_lines where source_line_id is not null
        and invoice_id in
        (select id from app.invoicing_invoices where customer_id = any(${ids}::uuid[]))`;
      await tx`delete from app.invoicing_invoice_lines where invoice_id in
        (select id from app.invoicing_invoices where customer_id = any(${ids}::uuid[]))`;
      await tx`delete from app.invoicing_invoices
        where customer_id = any(${ids}::uuid[]) and kind = 'rectifying'`;
      await tx`delete from app.invoicing_invoices where customer_id = any(${ids}::uuid[])`;
      await resetInvoiceCounters(tx);
      const orders = await tx<{ id: string }[]>`
        select id::text from app.sales_orders where customer_id = any(${ids}::uuid[])`;
      const orderIds = orders.length > 0 ? orders.map((order) => order.id) : [randomUUID()];
      await tx`delete from app.sales_delivery_lines where delivery_id in
        (select id from app.sales_deliveries where order_id = any(${orderIds}::uuid[]))`;
      await tx`delete from app.sales_deliveries where order_id = any(${orderIds}::uuid[])`;
      await tx`delete from app.sales_order_lines where order_id = any(${orderIds}::uuid[])`;
      await tx`delete from app.sales_orders where id = any(${orderIds}::uuid[])`;
      await tx`delete from app.crm_contacts where name like ${`${tag}%`}`;
    });
    await deleteTestUsers([manager, salesUser, readonly].filter(Boolean));
    await closeFixtureDb();
    await closeDb();
  });

  it("invoices what was delivered and not yet invoiced, then the rest (J01)", async () => {
    // 4 pliers and 1 screwdriver; 2 pliers delivered.
    const order = await confirmedOrder([
      { description: "Alicate universal 180 mm", quantity: 4_000, unitPrice: 990 },
      { description: "Destornillador inalámbrico", quantity: 1_000, unitPrice: 6_490 },
    ]);
    const [pliers, screwdriver] = order.lineIds as [string, string];
    await deliver(order.id, [
      { orderLineId: pliers, quantity: 2_000 },
      { orderLineId: screwdriver, quantity: 0 },
    ]);

    const first = await createFromOrder(engine, salesUser.actor, order.id);
    // Invoiced (even as a draft): the partly delivered order is no longer cancelled.
    await expect(cancelOrder(engine, salesUser.actor, { orderId: order.id })).rejects.toMatchObject(
      {
        issues: [{ messageKey: "invoicing.locks.order" }],
      },
    );
    const lines = await withActor(manager.actor, (tx) => readLines(tx, first.invoiceId));
    expect(lines.map((line) => [line.description, line.quantity, line.net])).toEqual([
      ["Alicate universal 180 mm", 2_000, 1_980],
    ]);
    // 19,80 € + 21 % = 23,96 €.
    expect((await head(first.invoiceId))?.total).toBe(2_396);
    // The order's lines tab: what is invoiced of each line (drafts included).
    const invoiced = await withActor(manager.actor, (tx) =>
      engine.modules.hooks.applyFilters(
        "sales.order.invoiced_quantities",
        null,
        { orderId: order.id },
        { tx, actor: manager.actor },
      ),
    );
    expect(invoiced).toEqual({ [pliers]: 2_000 });
    // Nothing more delivered: nothing left to invoice.
    expect(
      await runCreateFromOrder(engine, salesUser.actor, context, { orderId: order.id }),
    ).toEqual({ status: "error", message: es.errors.orderInvoiced });

    // The rest is delivered: a second invoice with the rest.
    await deliver(order.id, [
      { orderLineId: pliers, quantity: 2_000 },
      { orderLineId: screwdriver, quantity: 1_000 },
    ]);
    const second = await createFromOrder(engine, salesUser.actor, order.id);
    const rest = await withActor(manager.actor, (tx) => readLines(tx, second.invoiceId));
    expect(rest.map((line) => [line.description, line.quantity])).toEqual([
      ["Alicate universal 180 mm", 2_000],
      ["Destornillador inalámbrico", 1_000],
    ]);
  });

  it("invoices a confirmed order not delivered at all in full, as before", async () => {
    const order = await confirmedOrder([
      { description: "Montaje de estanterías", quantity: 3_000, unitPrice: 2_500 },
    ]);
    const created = await createFromOrder(engine, salesUser.actor, order.id);
    const lines = await withActor(manager.actor, (tx) => readLines(tx, created.invoiceId));
    expect(lines.map((line) => line.quantity)).toEqual([3_000]);
    // A later delivery does not invoice it twice.
    await deliver(order.id, [{ orderLineId: order.lineIds[0] as string, quantity: 3_000 }]);
    expect(
      await runCreateFromOrder(engine, salesUser.actor, context, { orderId: order.id }),
    ).toEqual({ status: "error", message: es.errors.orderInvoiced });
  });

  it("rounds the VAT once per rate; drafts are not owed; old invoices keep their totals", async () => {
    // 10 × 6,75 € + 2 × 79,90 € at 21 %: lines 14,18 + 33,56 = 47,74 €, base 227,30 € → 47,73 €.
    const saved = await engine.records.save(salesUser.actor, INVOICE, { values: { customer } });
    for (const [quantity, unitPrice] of [
      [10_000, 675],
      [2_000, 7_990],
    ] as const) {
      await saveInvoiceLine(engine, salesUser.actor, {
        invoiceId: saved.record.id,
        description: "Línea",
        quantity,
        unitPrice,
        discount: 0,
        taxRateId: "iva21",
      });
    }
    const draftId = saved.record.id;
    expect(await head(draftId)).toMatchObject({ total: 27_503, amountDue: 0, state: "draft" });
    // Drafts are not owed anywhere: the model's field (lists, CSV, MCP, REST) says 0.
    const read = await engine.data.get(readonly.actor, INVOICE, draftId);
    expect(read?.record.values).toMatchObject({
      amount_tax: 4_773,
      amount_total: 27_503,
      amount_due: 0,
      amount_refund: 0,
    });
    await issueInvoice(engine, manager.actor, { invoiceId: draftId });
    expect(await head(draftId)).toMatchObject({ total: 27_503, amountDue: 27_503 });

    // An invoice issued before the rule (a system write, as the migration left them) keeps the
    // sum of its lines' taxes; its rectifying invoice follows it, so a full one adds up to zero.
    const [old] = await asSystem(
      (tx) => tx<{ id: string }[]>`
        insert into app.invoicing_invoices (customer_id, tax_rounding) values
          (${customer}::uuid, 'line') returning id::text`,
    );
    const oldId = old?.id as string;
    await asSystem(async (tx) => {
      await tx`insert into app.invoicing_invoice_lines (invoice_id, position, description,
          quantity, unit_price, tax_rate_id, tax_rate_bp, amount_net, amount_tax)
        values (${oldId}::uuid, 1, 'A', 10, 675, 'iva21', 2100, 6750, 1418),
          (${oldId}::uuid, 2, 'B', 2, 7990, 'iva21', 2100, 15980, 3356)`;
      await tx`update app.invoicing_invoices set status = 'issued' where id = ${oldId}::uuid`;
    });
    expect((await head(oldId))?.total).toBe(27_504);
    expect((await head(oldId))?.taxRounding).toBe("line");
    const rectifying = await createRectifying(engine, manager.actor, {
      invoiceId: oldId,
      reason: "Anulada",
    });
    expect(await head(rectifying.invoiceId)).toMatchObject({ taxRounding: "line", total: -27_504 });
    await issueInvoice(engine, manager.actor, { invoiceId: rectifying.invoiceId });
    expect(await head(oldId)).toMatchObject({ status: "cancelled", state: "cancelled" });
  });

  it("reads partly paid, then paid (J02)", async () => {
    const id = await issued([{ description: "Taladro", quantity: 1_000, unitPrice: 7_000 }]);
    expect(await pay(id, "40,50")).toMatchObject({ status: "ok" });
    expect(await head(id)).toMatchObject({ state: "partly_paid", amountDue: 4_420 });
    expect(await pay(id, "44,20")).toMatchObject({ status: "ok" });
    expect((await head(id))?.state).toBe("paid");
  });

  it("owes the customer a refund after a rectifying invoice on a paid invoice (J03)", async () => {
    // 2 hammers at 7,48 € + 21 % = 18,10 €; paid by card.
    const id = await issued([{ description: "Martillo", quantity: 2_000, unitPrice: 748 }]);
    expect(await pay(id, "18,10")).toMatchObject({ status: "ok" });
    // One hammer back: R… −9,05 €.
    const rectifying = await createRectifying(engine, manager.actor, {
      invoiceId: id,
      reason: "Devuelve un martillo",
    });
    const [line] = await withActor(manager.actor, (tx) => readLines(tx, rectifying.invoiceId));
    await saveInvoiceLine(engine, manager.actor, {
      invoiceId: rectifying.invoiceId,
      lineId: line?.id as string,
      description: "Martillo",
      quantity: -1_000,
      unitPrice: 748,
      discount: 0,
      taxRateId: "iva21",
    });
    await issueInvoice(engine, manager.actor, { invoiceId: rectifying.invoiceId });
    // No negative "pending": 9,05 € to give back.
    expect(await head(id)).toMatchObject({
      status: "issued",
      state: "refund_due",
      amountDue: 0,
      amountRefund: 905,
    });
    // A payment is refused, a refund beyond what is owed too.
    expect(await pay(id, "1,00")).toMatchObject({ status: "error" });
    expect(await pay(id, "9,06", "refund")).toMatchObject({
      status: "error",
      fieldErrors: { amount: [es.errors.overRefund] },
    });
    const over = await withActor(manager.actor, async (tx) => {
      await beginOperation(tx, {
        kind: "save",
        subject: "invoicing.payment",
        summary: { key: "a.b" },
      });
      await tx`insert into app.invoicing_payments (invoice_id, kind, amount, method)
        values (${id}::uuid, 'refund', 906, 'card')`;
    }).catch((error: { constraint_name?: string }) => error.constraint_name);
    expect(over).toBe("invoicing_payments_over_refund");
    expect(await pay(id, "9,05", "refund")).toMatchObject({
      status: "ok",
      message: es.payments.refundRegistered,
    });
    expect(await head(id)).toMatchObject({
      state: "paid",
      amountPaid: 905,
      amountDue: 0,
      amountRefund: 0,
    });
  });

  it("refunds a paid invoice rectified in full: cancelled once the money is back", async () => {
    const id = await issued([{ description: "Curso", quantity: 1_000, unitPrice: 1_000 }]);
    expect(await pay(id, "12,10")).toMatchObject({ status: "ok" });
    const rectifying = await createRectifying(engine, manager.actor, {
      invoiceId: id,
      reason: "Curso anulado",
    });
    await issueInvoice(engine, manager.actor, { invoiceId: rectifying.invoiceId });
    expect(await head(id)).toMatchObject({
      status: "cancelled",
      state: "refund_due",
      amountRefund: 1_210,
    });
    expect(await pay(id, "12,10", "refund")).toMatchObject({ status: "ok" });
    expect(await head(id)).toMatchObject({ state: "cancelled", amountRefund: 0 });
  });

  it("rectifies in several parts, never beyond what is left of a line (J04)", async () => {
    const id = await issued([{ description: "Martillo", quantity: 2_000, unitPrice: 748 }]);
    const first = await createRectifying(engine, manager.actor, { invoiceId: id, reason: "Uno" });
    const [line] = await withActor(manager.actor, (tx) => readLines(tx, first.invoiceId));
    expect(line).toMatchObject({ quantity: -2_000 });
    await saveInvoiceLine(engine, manager.actor, {
      invoiceId: first.invoiceId,
      lineId: line?.id as string,
      description: "Martillo",
      quantity: -1_000,
      unitPrice: 748,
      discount: 0,
      taxRateId: "iva21",
    });
    // One draft at a time.
    await expect(
      createRectifying(engine, manager.actor, { invoiceId: id, reason: "Otro" }),
    ).rejects.toMatchObject({ issues: [{ messageKey: "invoicing.errors.alreadyRectified" }] });
    await issueInvoice(engine, manager.actor, { invoiceId: first.invoiceId });
    expect((await head(id))?.status).toBe("issued");

    // A second one: only what is left (one hammer); more than that is refused on the line, saying
    // how much is left (round 2, J03).
    const second = await createRectifying(engine, manager.actor, { invoiceId: id, reason: "Dos" });
    const [left] = await withActor(manager.actor, (tx) => readLines(tx, second.invoiceId));
    expect(left).toMatchObject({ quantity: -1_000 });
    await expect(
      saveInvoiceLine(engine, manager.actor, {
        invoiceId: second.invoiceId,
        lineId: left?.id as string,
        description: "Martillo",
        quantity: -2_000,
        unitPrice: 748,
        discount: 0,
        taxRateId: "iva21",
      }),
    ).rejects.toMatchObject({
      issues: [{ messageKey: "invoicing.errors.overRectifiedLine", params: { left: 1 } }],
    });
    await saveInvoiceLine(engine, manager.actor, {
      invoiceId: second.invoiceId,
      lineId: left?.id as string,
      description: "Martillo",
      quantity: -1_000,
      unitPrice: 748,
      discount: 0,
      taxRateId: "iva21",
    });
    await issueInvoice(engine, manager.actor, { invoiceId: second.invoiceId });
    // Every line rectified: the original is cancelled, and nothing is left to rectify.
    expect(await head(id)).toMatchObject({ status: "cancelled", amountDue: 0 });
    expect((await head(id))?.rectifiedBy).toHaveLength(2);
    await expect(
      createRectifying(engine, manager.actor, { invoiceId: id, reason: "Tres" }),
    ).rejects.toMatchObject({ issues: [{ messageKey: "invoicing.errors.rectifies" }] });
  });

  /** Rectifies `invoiceId`: each line left on the draft gets the quantity `keep` says (null: removed). */
  async function rectifyAndIssue(
    invoiceId: string,
    keep: (index: number) => number | null,
  ): Promise<string> {
    const created = await createRectifying(engine, manager.actor, { invoiceId, reason: "Parte" });
    const lines = await withActor(manager.actor, (tx) => readLines(tx, created.invoiceId));
    for (const [index, line] of lines.entries()) {
      const quantity = keep(index);
      if (quantity === null) {
        await removeLine(engine, manager.actor, line.id);
      } else if (quantity !== line.quantity) {
        await saveInvoiceLine(engine, manager.actor, {
          invoiceId: created.invoiceId,
          lineId: line.id,
          description: line.description,
          quantity,
          unitPrice: line.unitPrice,
          discount: line.discount,
          taxRateId: line.rateId,
        });
      }
    }
    await issueInvoice(engine, manager.actor, { invoiceId: created.invoiceId });
    return created.invoiceId;
  }

  it("rectifies line by line without ever taking back a cent more than the original", async () => {
    // 12,50 € + 7,50 € at 21 %: base 20,00 €, VAT 4,20 €, total 24,20 €. Each line alone rounds
    // up (2,625 → 2,63; 1,575 → 1,58): the second rectifying invoice takes what is left, 1,57 €.
    const lines = [
      { description: "Brocha", quantity: 1_000, unitPrice: 1_250 },
      { description: "Rodillo", quantity: 1_000, unitPrice: 750 },
    ];
    const unpaid = await issued(lines);
    const first = await rectifyAndIssue(unpaid, (index) => (index === 0 ? -1_000 : null));
    expect((await head(first))?.total).toBe(-1_513);
    const second = await rectifyAndIssue(unpaid, () => -1_000);
    expect((await head(second))?.total).toBe(-907);
    // Never paid: cancelled, nothing to give back.
    expect(await head(unpaid)).toMatchObject({
      status: "cancelled",
      state: "cancelled",
      amountDue: 0,
      amountRefund: 0,
    });
    // Lists, MCP and REST say the same: 1,57 € of VAT on 7,50 €.
    const read = await engine.data.get(readonly.actor, INVOICE, second);
    expect(read?.record.values).toMatchObject({ amount_tax: -157, amount_total: -907 });

    // Paid in full first: exactly what was paid is given back, never a cent more.
    const paid = await issued(lines);
    expect(await pay(paid, "24,20")).toMatchObject({ status: "ok" });
    await rectifyAndIssue(paid, (index) => (index === 0 ? -1_000 : null));
    await rectifyAndIssue(paid, () => -1_000);
    expect(await head(paid)).toMatchObject({ state: "refund_due", amountRefund: 2_420 });
    expect(await pay(paid, "24,21", "refund")).toMatchObject({
      status: "error",
      fieldErrors: { amount: [es.errors.overRefund] },
    });
    expect(await pay(paid, "24,20", "refund")).toMatchObject({ status: "ok" });
    expect(await head(paid)).toMatchObject({ state: "cancelled", amountRefund: 0 });

    // One line of 2 × 12,50 € given back one unit at a time: 15,13 € then 15,12 € (VAT 5,25 €).
    const two = await issued([{ description: "Brocha", quantity: 2_000, unitPrice: 1_250 }]);
    expect((await head(two))?.total).toBe(3_025);
    const once = await rectifyAndIssue(two, () => -1_000);
    const twice = await rectifyAndIssue(two, () => -1_000);
    expect([(await head(once))?.total, (await head(twice))?.total]).toEqual([-1_513, -1_512]);
    expect(await head(two)).toMatchObject({ status: "cancelled", amountRefund: 0 });

    // Below zero in money is refused, with no tolerance (a dearer price on the line).
    const cheap = await issued([{ description: "Cinta", quantity: 1_000, unitPrice: 300 }]);
    const draft = await createRectifying(engine, manager.actor, { invoiceId: cheap, reason: "x" });
    const [only] = await withActor(manager.actor, (tx) => readLines(tx, draft.invoiceId));
    await saveInvoiceLine(engine, manager.actor, {
      invoiceId: draft.invoiceId,
      lineId: only?.id as string,
      description: "Cinta",
      quantity: -1_000,
      unitPrice: 301,
      discount: 0,
      taxRateId: "iva21",
    });
    await expect(
      issueInvoice(engine, manager.actor, { invoiceId: draft.invoiceId }),
    ).rejects.toMatchObject({ issues: [{ messageKey: "invoicing.errors.overRectified" }] });
  });

  it("leaves rectifying to managers: the service and the database refuse the sales role", async () => {
    const id = await issued([{ description: "Cinta", quantity: 1_000, unitPrice: 300 }]);
    await expect(
      createRectifying(engine, salesUser.actor, { invoiceId: id, reason: "x" }),
    ).rejects.toBeInstanceOf(PermissionError);
    const direct = await withActor(salesUser.actor, async (tx) => {
      await beginOperation(tx, { kind: "save", subject: INVOICE, summary: { key: "a.b" } });
      await tx`insert into app.invoicing_invoices (customer_id, kind, rectifies_id, rectify_reason)
        values (${customer}::uuid, 'rectifying', ${id}::uuid, 'x')`;
    }).catch((error: { code?: string }) => error.code);
    expect(direct).toBe("42501");
    // The sales person keeps drafts.
    const draft = await engine.records.save(salesUser.actor, INVOICE, { values: { customer } });
    expect(draft.record.values.status).toBe("draft");
  });

  it("locks a confirmed order's header; its status still moves (C02)", async () => {
    const order = await confirmedOrder([{ description: "Riego", quantity: 1_000, unitPrice: 100 }]);
    await expect(
      engine.records.save(salesUser.actor, "sales.order", {
        id: order.id,
        values: { customer: other },
      }),
    ).rejects.toMatchObject({ issues: [{ messageKey: "sales.locks.header" }] });
    await expect(
      engine.records.save(salesUser.actor, "sales.order", {
        id: order.id,
        values: { notes: "Cambio" },
      }),
    ).rejects.toMatchObject({ issues: [{ messageKey: "sales.locks.header" }] });
    // The form says why, read-only.
    const definition = engine.models.get("sales.order");
    expect(
      definition?.formLockedReason?.({
        id: order.id,
        values: { status: "confirmed" },
        deleted: false,
      }),
    ).toBe("sales.locks.header");
    expect(
      definition?.formLockedReason?.({ id: order.id, values: { status: "sent" }, deleted: false }),
    ).toBeNull();
    // Cancelling still works, and a cancelled order's header stays locked.
    await cancelOrder(engine, salesUser.actor, { orderId: order.id });
    await expect(
      engine.records.save(salesUser.actor, "sales.order", {
        id: order.id,
        values: { valid_until: today },
      }),
    ).rejects.toMatchObject({ issues: [{ messageKey: "sales.locks.header" }] });
  });

  it("names the allowed values of a choice filter in the MCP list tool", async () => {
    const definition = engine.models.get(INVOICE);
    if (!definition) throw new Error("the invoice model is missing");
    const schema = await engine.resolver.getModelSchema(INVOICE, readonly.actor);
    const list = modelTools(engine, readonly.actor, definition, schema, context).find(
      (tool) => tool.name === "invoicing_invoice_list",
    );
    const description = JSON.stringify(list?.inputSchema);
    expect(description).toContain(
      "state: draft, issued, partly_paid, paid, overdue, refund_due, cancelled",
    );
    await expect(
      list?.run({ filters: [{ field: "state", operator: "in", values: ["vencida"] }] }),
    ).rejects.toMatchObject({
      code: "invalid_query",
      message: expect.stringContaining(
        'Filter "state" does not accept "vencida". Allowed values: draft, issued',
      ),
    });
    await expect(
      list?.run({ filters: [{ field: "nope", operator: "eq", values: ["x"] }] }),
    ).rejects.toMatchObject({ message: expect.stringContaining('unknown filter field "nope"') });
  });
});
