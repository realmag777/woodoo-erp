// The reads behind the public API for invoicing (api.ts): an order or a delivery note with its
// lines, as the actor reads them (read permission first, then RLS).
import "server-only";

import { withActor, type Actor, type Tx } from "@/core/db";
import { requirePermission } from "@/core/permissions/can";
import { RecordError } from "@/core/records";

import type { DeliveryForInvoice, InvoiceLine, OrderForInvoice } from "./api";
import { DELIVERY_SUBJECT, ORDER_SUBJECT } from "./models";

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface LineRow {
  id: string;
  product_id: string | null;
  description: string;
  quantity: string;
  unit_price: string;
  discount: string;
  tax_rate_id: string;
  tax_rate_bp: number;
  amount_net: string;
  amount_tax: string;
}

const invoiceLine = (row: LineRow, quantity = row.quantity): InvoiceLine => ({
  orderLineId: row.id,
  productId: row.product_id,
  description: row.description,
  quantity,
  unitPrice: Number(row.unit_price),
  discount: row.discount,
  taxRateId: row.tax_rate_id,
  taxRateBp: row.tax_rate_bp,
});

async function orderLines(tx: Tx, orderId: string): Promise<LineRow[]> {
  return tx<LineRow[]>`
    select id::text, product_id::text, description, quantity::text, unit_price::text,
      discount::text, tax_rate_id, tax_rate_bp, amount_net::text, amount_tax::text
    from app.sales_order_lines
    where order_id = ${orderId}::uuid and deleted_at is null
    order by position, created_at, id
  `;
}

export async function getOrderForInvoice(
  actor: Actor,
  id: string,
): Promise<OrderForInvoice | null> {
  await requirePermission(actor, ORDER_SUBJECT, "read");
  if (!uuidPattern.test(id)) return null;
  return withActor(actor, async (tx) => {
    const [order] = await tx<
      { id: string; number: string; status: string; customer_id: string; currency: string }[]
    >`
      select id::text, number, status, customer_id::text, currency
      from app.sales_orders where id = ${id}::uuid
    `;
    if (!order) return null;
    const lines = await orderLines(tx, order.id);
    const delivered = await tx<{ id: string; delivered: string }[]>`
      select l.id::text, app.sales_order_line_delivered(l.id)::text as delivered
      from app.sales_order_lines l
      where l.order_id = ${order.id}::uuid and l.deleted_at is null
    `;
    const deliveredOf = new Map(delivered.map((row) => [row.id, row.delivered]));
    return {
      id: order.id,
      number: order.number,
      status: order.status,
      customerId: order.customer_id,
      currency: order.currency,
      anyDelivered: delivered.some((row) => Number(row.delivered) > 0),
      lines: lines.map((row) => ({
        ...invoiceLine(row),
        net: Number(row.amount_net),
        tax: Number(row.amount_tax),
        delivered: deliveredOf.get(row.id) ?? "0",
      })),
    };
  });
}

export async function getDeliveryForInvoice(
  actor: Actor,
  id: string,
): Promise<DeliveryForInvoice | null> {
  await requirePermission(actor, DELIVERY_SUBJECT, "read");
  if (!uuidPattern.test(id)) return null;
  return withActor(actor, async (tx) => {
    const [delivery] = await tx<
      {
        id: string;
        number: string;
        status: string;
        order_id: string;
        order_number: string;
        customer_id: string;
      }[]
    >`
      select d.id::text, d.number, d.status, d.order_id::text, o.number as order_number,
        o.customer_id::text
      from app.sales_deliveries d join app.sales_orders o on o.id = d.order_id
      where d.id = ${id}::uuid
    `;
    if (!delivery) return null;
    const delivered = await tx<{ order_line_id: string; quantity: string }[]>`
      select order_line_id::text, quantity::text from app.sales_delivery_lines
      where delivery_id = ${delivery.id}::uuid and deleted_at is null
    `;
    const quantities = new Map(delivered.map((row) => [row.order_line_id, row.quantity]));
    const lines = (await orderLines(tx, delivery.order_id))
      .filter((row) => quantities.has(row.id))
      .map((row) => invoiceLine(row, quantities.get(row.id)));
    return {
      id: delivery.id,
      number: delivery.number,
      orderId: delivery.order_id,
      orderNumber: delivery.order_number,
      customerId: delivery.customer_id,
      status: delivery.status,
      lines,
    };
  });
}

const invoiceable = new Set(["confirmed", "partially_delivered", "delivered"]);

export async function markInvoiced(actor: Actor, orderId: string): Promise<void> {
  await requirePermission(actor, ORDER_SUBJECT, "write");
  const order = await getOrderForInvoice(actor, orderId);
  if (!order) throw new RecordError("not_found", { subject: ORDER_SUBJECT });
  if (!invoiceable.has(order.status)) {
    throw new RecordError(
      "invalid",
      { subject: ORDER_SUBJECT },
      { issues: [{ field: "status", messageKey: "sales.errors.notInvoiceable" }] },
    );
  }
}
