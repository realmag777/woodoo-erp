// Delivery notes and the rest of stage 5b against the local database (DIRECTRICES 3.5, 3.6, 9.3,
// 14.1, 14.2): a partial delivery then the rest — out moves and the release of the reservation,
// the order partially delivered then delivered — quantities never beyond what is left (also two
// drafts racing), a validated note final (no undo, no edit), a delivered order not cancelled, the
// lock filter `sales.order.locked_reason` (a fixture listener stands in for invoicing), the public
// API for invoicing, the PDFs (customer's tax id, markup as text) and the order row lock of the
// lines' guard (a line saved during a confirmation is refused, never left unreserved).
import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { closeDb, withActor, type Actor } from "@/core/db";
import { createEngine, type Engine } from "@/core/engine";
import { createMemoryOutbox, type MemoryOutbox } from "@/core/hooks";
import { createMemoryModuleStateStore } from "@/core/modules";
import { PermissionError } from "@/core/permissions";
import { beginOperation, finishOperation } from "@/core/records";
import { createViewContext } from "@/core/views/format";
import coreEs from "@/messages/es.json";
import { modules } from "@/modules";
import { salesApi } from "@/modules/sales/api";
import {
  cancelDeliveryCommand,
  runCreateDelivery,
  validateDeliveryCommand,
} from "@/modules/sales/commands/deliveries";
import { cancelCommand } from "@/modules/sales/commands/status";
import {
  cancelDelivery,
  createDelivery,
  deliveriesOf,
  readDelivery,
  readDeliveryLines,
  remainingOf,
  validateDelivery,
} from "@/modules/sales/deliveries";
import { renderDeliveryPdf, renderOrderPdf } from "@/modules/sales/documents";
import es from "@/modules/sales/i18n/es.json";
import { saveLine } from "@/modules/sales/lines";
import { cancelOrder, previewConfirm, readOrder } from "@/modules/sales/orders";
import {
  asSystem,
  closeFixtureDb,
  createTestUser,
  deleteTestUsers,
  skipDb,
  type TestUser,
} from "@/tests/helpers/db";
import { pdfText } from "@/tests/helpers/pdf-text";

const messages: Record<string, unknown> = { ...coreEs, sales: es };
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
const MAIN_WAREHOUSE = "7b1f0000-0000-4000-8000-000000000001";
const year = new Date().getUTCFullYear();

describe.skipIf(skipDb)("sales delivery notes", () => {
  let engine: Engine;
  let outbox: MemoryOutbox;
  let manager: TestUser;
  let salesUser: TestUser;
  let warehouse: TestUser;
  let readonly: TestUser;
  const tag = `alb-${randomUUID().slice(0, 8)}`;
  const products: string[] = [];
  let customer: string;
  /** Orders the fixture listener says are invoiced. */
  const locked = new Set<string>();

  async function product(stock: number | null) {
    const [row] = await asSystem(
      (tx) => tx<{ id: string }[]>`
        insert into app.inventory_products (sku, name, kind, unit, sale_price, tax_rate_id)
        values (${`${tag}-${products.length + 1}`}, ${`${tag} producto ${products.length + 1}`},
          ${stock === null ? "service" : "product"}, 'ud', 1000, 'iva21')
        returning id::text
      `,
    );
    const id = (row as { id: string }).id;
    products.push(id);
    if (stock) {
      await asSystem(
        (tx) => tx`
          insert into app.inventory_stock_moves (product_id, warehouse_id, kind, quantity, reason)
          values (${id}::uuid, ${MAIN_WAREHOUSE}::uuid, 'in', ${stock}, 'Inicial')
        `,
      );
    }
    return id;
  }

  /** A confirmed order with these lines (thousandths), as the sales person. */
  async function confirmedOrder(
    lines: readonly { productId: string | null; quantity: number; description?: string }[],
  ) {
    const saved = await engine.records.save(salesUser.actor, "sales.order", {
      values: { customer },
    });
    const id = saved.record.id;
    for (const line of lines) {
      await saveLine(engine, salesUser.actor, {
        orderId: id,
        productId: line.productId,
        description: line.description ?? "Línea",
        quantity: line.quantity,
        unitPrice: 1_000,
        discount: 0,
        taxRateId: "iva21",
      });
    }
    const preview = await previewConfirm(engine, salesUser.actor, { orderId: id });
    await engine.changes.apply(salesUser.actor, preview.token as string, preview.count);
    return { id, number: String(saved.record.values.number) };
  }

  const level = async (productId: string) => {
    const [row] = await withActor(
      manager.actor,
      (tx) => tx<{ on_hand: string; reserved: string }[]>`
        select on_hand::text, reserved::text from app.inventory_stock_levels
        where product_id = ${productId}::uuid
      `,
    );
    return { onHand: Number(row?.on_hand ?? 0), reserved: Number(row?.reserved ?? 0) };
  };

  const status = async (orderId: string) =>
    (await withActor(manager.actor, (tx) => readOrder(tx, orderId)))?.status;

  const lineIds = (orderId: string) => withActor(salesUser.actor, (tx) => remainingOf(tx, orderId));

  beforeAll(async () => {
    outbox = createMemoryOutbox();
    engine = await createEngine(modules, {
      moduleState: createMemoryModuleStateStore(),
      outbox,
    });
    // A fixture listener stands in for invoicing (stage 6).
    engine.modules.hooks.addFilter("sales.order.locked_reason", (value, target) =>
      locked.has(target.orderId) ? "sales.errors.notInvoiceable" : value,
    );
    [manager, salesUser, warehouse, readonly] = await Promise.all([
      createTestUser("manager"),
      createTestUser("sales"),
      createTestUser("warehouse"),
      createTestUser("readonly"),
    ]);
    const [row] = await asSystem(
      (tx) => tx<{ id: string }[]>`
        insert into app.crm_contacts (kind, name, tax_id, street, postal_code, city)
        values ('company', ${`${tag} Reformas Turia S.L.`}, 'B46765432', 'Calle Xàtiva 3',
          '46002', 'Valencia')
        returning id::text
      `,
    );
    customer = (row as { id: string }).id;
  });

  afterAll(async () => {
    const ids = products.length > 0 ? products : [randomUUID()];
    await asSystem(async (tx) => {
      const orders = await tx<{ id: string }[]>`
        select id::text from app.sales_orders where customer_id = ${customer}::uuid
      `;
      const orderIds = orders.length > 0 ? orders.map((order) => order.id) : [randomUUID()];
      await tx`delete from app.inventory_stock_moves where reverses_move_id is not null
        and product_id = any(${ids}::uuid[])`;
      await tx`delete from app.inventory_stock_moves where product_id = any(${ids}::uuid[])`;
      await tx`delete from app.sales_delivery_lines where delivery_id in
        (select id from app.sales_deliveries where order_id = any(${orderIds}::uuid[]))`;
      await tx`delete from app.sales_deliveries where order_id = any(${orderIds}::uuid[])`;
      await tx`delete from app.sales_order_lines where order_id = any(${orderIds}::uuid[])`;
      await tx`delete from app.sales_orders where id = any(${orderIds}::uuid[])`;
      await tx`delete from app.inventory_products where id = any(${ids}::uuid[])`;
      await tx`delete from app.crm_contacts where id = ${customer}::uuid`;
    });
    await deleteTestUsers([manager, salesUser, warehouse, readonly].filter(Boolean));
    await closeFixtureDb();
    await closeDb();
  });

  it("delivers part, then the rest: out moves, the reservation ends, the order follows", async () => {
    const a = await product(10);
    const b = await product(5);
    const order = await confirmedOrder([
      { productId: a, quantity: 5_000, description: "A" },
      { productId: b, quantity: 2_000, description: "B" },
      { productId: null, quantity: 1_000, description: "Montaje" },
    ]);
    expect(await level(a)).toEqual({ onHand: 10, reserved: 5 });
    const [lineA, lineB, lineText] = await lineIds(order.id);

    // A partial note: 3 of A, all of B, none of the text line.
    const first = await createDelivery(engine, salesUser.actor, {
      orderId: order.id,
      lines: [
        { orderLineId: lineA?.orderLineId as string, quantity: 3_000 },
        { orderLineId: lineB?.orderLineId as string, quantity: 2_000 },
        { orderLineId: lineText?.orderLineId as string, quantity: 0 },
      ],
    });
    expect(first.number).toMatch(new RegExp(`^A${year}-\\d{4,}$`));
    const lines = await withActor(salesUser.actor, (tx) => readDeliveryLines(tx, first.deliveryId));
    expect(lines.map((line) => [line.description, line.quantity])).toEqual([
      ["A", 3_000],
      ["B", 2_000],
    ]);
    // A draft moves nothing.
    expect(await level(a)).toEqual({ onHand: 10, reserved: 5 });

    // Validated by the warehouse.
    const done = await validateDeliveryCommand.run(
      { engine, actor: warehouse.actor, context },
      { deliveryId: first.deliveryId },
    );
    expect(done).toMatchObject({ status: "ok" });
    expect(await level(a)).toEqual({ onHand: 7, reserved: 2 });
    expect(await level(b)).toEqual({ onHand: 3, reserved: 0 });
    expect(await status(order.id)).toBe("partially_delivered");
    const validated = outbox.records.filter(
      (record) =>
        record.event === "sales.delivery.validated" &&
        (record.payload as { deliveryId?: string }).deliveryId === first.deliveryId,
    );
    expect(validated).toHaveLength(1);
    expect(validated[0]?.payload).toMatchObject({ orderId: order.id, reference: first.number });
    // Final: no undo, no edit.
    const head = await withActor(salesUser.actor, (tx) => readDelivery(tx, first.deliveryId));
    expect(head?.validatedAt).not.toBeNull();
    await expect(
      engine.changes.previewUndo(manager.actor, (done as { operationId: string }).operationId),
    ).rejects.toMatchObject({
      code: "undo_refused",
      params: { reason: "sales.undo.deliveryValidated" },
    });
    await expect(
      engine.records.save(salesUser.actor, "sales.delivery", {
        id: first.deliveryId,
        values: { notes: "tarde" },
      }),
    ).rejects.toMatchObject({ code: "locked" });
    expect(
      await cancelDeliveryCommand.run(
        { engine, actor: salesUser.actor, context },
        { deliveryId: first.deliveryId },
      ),
    ).toMatchObject({ status: "error", message: es.errors.deliveryTransition });

    // What is left, then the rest through the command (numbers in Spanish).
    const left = await lineIds(order.id);
    expect(left.map((line) => line.remaining)).toEqual([2_000, 0, 1_000]);
    const second = await runCreateDelivery(engine, salesUser.actor, context, {
      orderId: order.id,
      lines: [
        { orderLineId: lineA?.orderLineId, quantity: "2" },
        { orderLineId: lineText?.orderLineId, quantity: "1" },
      ],
    });
    expect(second).toMatchObject({ status: "ok" });
    const secondId = (second as unknown as { data: { deliveryId: string } }).data.deliveryId;
    await validateDelivery(engine, salesUser.actor, { deliveryId: secondId });
    expect(await level(a)).toEqual({ onHand: 5, reserved: 0 });
    expect(await status(order.id)).toBe("delivered");
    expect(
      (await withActor(salesUser.actor, (tx) => deliveriesOf(tx, order.id))).map(
        (delivery) => delivery.status,
      ),
    ).toEqual(["validated", "validated"]);

    // A delivered order is not cancelled, and nothing is left to deliver.
    await expect(cancelOrder(engine, salesUser.actor, { orderId: order.id })).rejects.toMatchObject(
      {
        code: "invalid",
      },
    );
    await expect(
      createDelivery(engine, salesUser.actor, {
        orderId: order.id,
        lines: [{ orderLineId: lineA?.orderLineId as string, quantity: 1 }],
      }),
    ).rejects.toMatchObject({ issues: [{ messageKey: "sales.errors.deliveryOrderStatus" }] });
  });

  it("never delivers beyond what is left, also with two drafts", async () => {
    const a = await product(10);
    const order = await confirmedOrder([{ productId: a, quantity: 4_000 }]);
    const [line] = await lineIds(order.id);
    const orderLineId = line?.orderLineId as string;
    const over = await runCreateDelivery(engine, salesUser.actor, context, {
      orderId: order.id,
      lines: [{ orderLineId, quantity: "5" }],
    });
    expect(over).toMatchObject({
      status: "error",
      fieldErrors: { [orderLineId]: [es.errors.overRemaining] },
    });
    expect(
      await runCreateDelivery(engine, salesUser.actor, context, {
        orderId: order.id,
        lines: [{ orderLineId, quantity: "x" }],
      }),
    ).toMatchObject({ status: "error", fieldErrors: { [orderLineId]: [es.errors.quantity] } });
    expect(
      await runCreateDelivery(engine, salesUser.actor, context, {
        orderId: order.id,
        lines: [{ orderLineId, quantity: "0" }],
      }),
    ).toMatchObject({ status: "error", message: es.errors.deliveryNoLines });
    expect(await runCreateDelivery(engine, salesUser.actor, context, {})).toMatchObject({
      status: "error",
    });

    // Two drafts of 3 each, made before either is validated (4 ordered).
    const one = await createDelivery(engine, salesUser.actor, {
      orderId: order.id,
      lines: [{ orderLineId, quantity: 3_000 }],
    });
    const two = await createDelivery(engine, salesUser.actor, {
      orderId: order.id,
      lines: [{ orderLineId, quantity: 3_000 }],
    });
    await validateDelivery(engine, salesUser.actor, { deliveryId: one.deliveryId });
    await expect(
      validateDelivery(engine, salesUser.actor, { deliveryId: two.deliveryId }),
    ).rejects.toMatchObject({ issues: [{ messageKey: "sales.errors.overRemaining" }] });
    // The draft left over is cancelled.
    expect(
      await cancelDeliveryCommand.run(
        { engine, actor: salesUser.actor, context },
        { deliveryId: two.deliveryId },
      ),
    ).toMatchObject({ status: "ok" });
    expect(await level(a)).toEqual({ onHand: 7, reserved: 1 });
    expect(await status(order.id)).toBe("partially_delivered");
  });

  it("undoes a draft's creation, and keeps the delivered statuses to the deliveries", async () => {
    const a = await product(10);
    const order = await confirmedOrder([{ productId: a, quantity: 2_000 }]);
    const [line] = await lineIds(order.id);
    const created = await createDelivery(engine, salesUser.actor, {
      orderId: order.id,
      lines: [{ orderLineId: line?.orderLineId as string, quantity: 1_000 }],
    });
    // A note and its lines: more than one record, so its undo needs the bulk right (a manager);
    // a sales person cancels the draft instead.
    await expect(
      engine.changes.previewUndo(salesUser.actor, created.operationId),
    ).rejects.toBeInstanceOf(PermissionError);
    const undo = await engine.changes.previewUndo(manager.actor, created.operationId);
    await engine.changes.apply(manager.actor, undo.token as string, undo.count);
    expect(
      (await withActor(salesUser.actor, (tx) => readDelivery(tx, created.deliveryId)))?.status,
    ).toBe("cancelled");
    await expect(
      validateDelivery(engine, salesUser.actor, { deliveryId: created.deliveryId }),
    ).rejects.toMatchObject({ code: "invalid" });
    // A person cannot set the delivered statuses: they follow the deliveries.
    // (Checked at a module-level save: a generic one is refused earlier, serviceOnly.)
    await expect(
      engine.records.save(
        salesUser.actor,
        "sales.order",
        { id: order.id, values: { status: "delivered" } },
        { internal: true },
      ),
    ).rejects.toMatchObject({ issues: [{ messageKey: "sales.errors.statusTransition" }] });
    // A partially delivered order may still be cancelled: what is still reserved is released.
    const part = await createDelivery(engine, salesUser.actor, {
      orderId: order.id,
      lines: [{ orderLineId: line?.orderLineId as string, quantity: 1_000 }],
    });
    await validateDelivery(engine, salesUser.actor, { deliveryId: part.deliveryId });
    expect(await status(order.id)).toBe("partially_delivered");
    expect(await level(a)).toEqual({ onHand: 9, reserved: 1 });
    expect(
      await cancelCommand.run({ engine, actor: salesUser.actor, context }, { orderId: order.id }),
    ).toMatchObject({ status: "ok" });
    expect(await level(a)).toEqual({ onHand: 9, reserved: 0 });
    // A delivery note of a cancelled order is not made.
    await expect(
      createDelivery(engine, salesUser.actor, {
        orderId: order.id,
        lines: [{ orderLineId: line?.orderLineId as string, quantity: 1_000 }],
      }),
    ).rejects.toMatchObject({ code: "invalid" });
    expect(
      await cancelDeliveryCommand.run(
        { engine, actor: salesUser.actor, context },
        { deliveryId: 1 },
      ),
    ).toMatchObject({ status: "error" });
    await expect(
      cancelDelivery(engine, readonly.actor, { deliveryId: part.deliveryId }),
    ).rejects.toBeInstanceOf(PermissionError);
  });

  it("refuses to cancel a locked order or undo its operations (sales.order.locked_reason)", async () => {
    const a = await product(10);
    const saved = await engine.records.save(salesUser.actor, "sales.order", {
      values: { customer },
    });
    await saveLine(engine, salesUser.actor, {
      orderId: saved.record.id,
      productId: a,
      description: "A",
      quantity: 1_000,
      unitPrice: 1_000,
      discount: 0,
      taxRateId: "iva21",
    });
    const preview = await previewConfirm(engine, salesUser.actor, { orderId: saved.record.id });
    const confirmed = await engine.changes.apply(
      salesUser.actor,
      preview.token as string,
      preview.count,
    );
    locked.add(saved.record.id);
    try {
      expect(
        await cancelCommand.run(
          { engine, actor: salesUser.actor, context },
          { orderId: saved.record.id },
        ),
      ).toMatchObject({ status: "error", message: es.errors.notInvoiceable });
      await expect(
        engine.changes.previewUndo(manager.actor, confirmed.operationId),
      ).rejects.toMatchObject({
        code: "undo_refused",
        params: { reason: "sales.errors.notInvoiceable" },
      });
      await expect(
        engine.changes.previewUndo(salesUser.actor, saved.operationId as string),
      ).rejects.toMatchObject({ code: "undo_refused" });
    } finally {
      locked.delete(saved.record.id);
    }
    // Without the lock the same undo is allowed (it cancels the order and releases).
    const undo = await engine.changes.previewUndo(manager.actor, confirmed.operationId);
    expect(undo.count).toBeGreaterThan(0);
  });

  it("gives invoicing an order and a delivery note with their lines, as the actor reads them", async () => {
    const a = await product(10);
    const order = await confirmedOrder([{ productId: a, quantity: 3_000, description: "A" }]);
    const [line] = await lineIds(order.id);
    const delivery = await createDelivery(engine, salesUser.actor, {
      orderId: order.id,
      lines: [{ orderLineId: line?.orderLineId as string, quantity: 2_000 }],
    });
    const forInvoice = await salesApi.getOrderForInvoice(readonly.actor, order.id);
    expect(forInvoice).toMatchObject({
      number: order.number,
      status: "confirmed",
      customerId: customer,
      currency: "EUR",
      lines: [{ description: "A", quantity: "3.000", unitPrice: 1_000, net: 3_000, tax: 630 }],
    });
    expect(await salesApi.getDeliveryForInvoice(readonly.actor, delivery.deliveryId)).toMatchObject(
      {
        number: delivery.number,
        orderId: order.id,
        orderNumber: order.number,
        status: "draft",
        lines: [{ description: "A", quantity: "2.000", taxRateBp: 2_100 }],
      },
    );
    expect(await salesApi.getOrderForInvoice(readonly.actor, randomUUID())).toBeNull();
    expect(await salesApi.getOrderForInvoice(readonly.actor, "x")).toBeNull();
    expect(await salesApi.getDeliveryForInvoice(readonly.actor, randomUUID())).toBeNull();
    expect(await salesApi.getDeliveryForInvoice(readonly.actor, "x")).toBeNull();
    await expect(salesApi.markInvoiced(salesUser.actor, order.id)).resolves.toBeUndefined();
    await expect(salesApi.markInvoiced(readonly.actor, order.id)).rejects.toBeInstanceOf(
      PermissionError,
    );
    await expect(salesApi.markInvoiced(salesUser.actor, randomUUID())).rejects.toMatchObject({
      code: "not_found",
    });
    const draft = await engine.records.save(salesUser.actor, "sales.order", {
      values: { customer },
    });
    await expect(salesApi.markInvoiced(salesUser.actor, draft.record.id)).rejects.toMatchObject({
      issues: [{ messageKey: "sales.errors.notInvoiceable" }],
    });
  });

  it("renders the order and delivery PDFs with the tax data, markup as text", async () => {
    const a = await product(10);
    const order = await confirmedOrder([
      { productId: a, quantity: 1_000, description: "<script>alert(1)</script> Montaje" },
    ]);
    const pdf = await renderOrderPdf(engine, readonly.actor, context, order.id);
    expect(pdf?.filename).toBe(`${order.number}.pdf`);
    const text = pdfText(pdf?.bytes as Uint8Array);
    expect(text).toContain(`Pedido ${order.number}`);
    expect(text).toContain("NIF: B46765432");
    expect(text).toContain("<script>alert(1)</script> Montaje");
    expect(text).toContain("Calle Xàtiva 3");
    const [line] = await lineIds(order.id);
    const delivery = await createDelivery(engine, salesUser.actor, {
      orderId: order.id,
      lines: [{ orderLineId: line?.orderLineId as string, quantity: 1_000 }],
    });
    const note = await renderDeliveryPdf(engine, warehouse.actor, context, delivery.deliveryId);
    const noteText = pdfText(note?.bytes as Uint8Array);
    expect(noteText).toContain(`Albarán ${delivery.number}`);
    expect(noteText).toContain(order.number);
    expect(noteText).toContain("NIF: B46765432");
    // Nothing for an id that is not there (the route's 404, IDOR).
    expect(await renderOrderPdf(engine, readonly.actor, context, randomUUID())).toBeNull();
    expect(await renderOrderPdf(engine, readonly.actor, context, "x")).toBeNull();
    expect(await renderDeliveryPdf(engine, readonly.actor, context, randomUUID())).toBeNull();
    // A quotation is titled as one.
    const draft = await engine.records.save(salesUser.actor, "sales.order", {
      values: { customer, notes: "Entregar por la mañana" },
    });
    const quotation = pdfText(
      (
        (await renderOrderPdf(engine, readonly.actor, context, draft.record.id)) as {
          bytes: Uint8Array;
        }
      ).bytes,
    );
    expect(quotation).toContain(`Presupuesto ${String(draft.record.values.number)}`);
    expect(quotation).toContain("Entregar por la mañana");
  });

  it("locks the order row in the lines' guard: a line saved during a confirmation is refused", async () => {
    const a = await product(10);
    const saved = await engine.records.save(salesUser.actor, "sales.order", {
      values: { customer },
    });
    const orderId = saved.record.id;
    await saveLine(engine, salesUser.actor, {
      orderId,
      productId: a,
      description: "A",
      quantity: 1_000,
      unitPrice: 1_000,
      discount: 0,
      taxRateId: "iva21",
    });
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let updated: () => void = () => undefined;
    const confirming = new Promise<void>((resolve) => {
      updated = resolve;
    });
    // A confirmation holding the order row (its transaction still open).
    const confirmation = withActor(salesUser.actor, async (tx) => {
      const operationId = await beginOperation(tx, {
        kind: "save",
        subject: "sales.order",
        summary: { key: "operations.summary.saved" },
      });
      await tx`update app.sales_orders set status = 'confirmed' where id = ${orderId}::uuid`;
      updated();
      await gate;
      await finishOperation(tx, operationId, "applied");
    });
    await confirming;
    const line = saveLine(engine, salesUser.actor, {
      orderId,
      productId: a,
      description: "Tarde",
      quantity: 1_000,
      unitPrice: 1_000,
      discount: 0,
      taxRateId: "iva21",
    }).then(
      () => "saved",
      (error: unknown) => error,
    );
    await new Promise((resolve) => setTimeout(resolve, 300));
    release();
    await confirmation;
    expect(await line).toMatchObject({ issues: [{ messageKey: "sales.errors.linesLocked" }] });
  });

  it("lets warehouse validate but not create orders; readonly reads notes only", async () => {
    await expect(
      createDelivery(engine, readonly.actor, { orderId: randomUUID(), lines: [] }),
    ).rejects.toBeInstanceOf(PermissionError);
    await expect(
      createDelivery(engine, warehouse.actor, { orderId: randomUUID(), lines: [] }),
    ).rejects.toMatchObject({ code: "not_found" });
    const actor: Actor = readonly.actor;
    expect(await engine.data.list(actor, "sales.delivery", {})).toBeDefined();
  });
});
