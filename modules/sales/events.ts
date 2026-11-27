// The sales module's domain events (SPEC, manifest `webhookEvents`), emitted from the core's
// `record.sales.order.saved` inside the write's transaction, so each commits — and reaches the
// outbox for webhooks — with the change that caused it, or not at all (DIRECTRICES 1.4):
// - `sales.quotation.sent` when a draft is marked as sent;
// - `sales.order.confirmed` when an order is confirmed: inventory reserves its product lines in
//   the same operation;
// - `sales.order.cancelled` when an order is cancelled: inventory releases what it holds;
// - `sales.delivery.validated` when a delivery note is validated: inventory issues and releases.
// The previous status comes from the write's own audit entry (the only store of before-values,
// 3.6). An undo emits nothing: the core writes the opposite stock moves of the operation it undoes
// itself (a released reservation comes back, a reservation is released), and an undo may write
// nothing outside that operation's records.
import "server-only";

import type { EmitContext, EventName, EventPayload, RecordSavedEvent } from "@/core/hooks";
import { isWriteContext } from "@/core/records";

import { readDelivery, readDeliveryLines } from "./deliveries";
import { stockLinesOf } from "./orders";

export type Emit = <N extends EventName>(
  event: N,
  payload: EventPayload<N>,
  context?: EmitContext,
) => Promise<void>;

export async function onOrderSaved(
  saved: RecordSavedEvent,
  context: EmitContext | undefined,
  emit: Emit,
): Promise<void> {
  if (saved.action === "create" || !isWriteContext(context)) return;
  const { tx } = context;
  const [entry] = await tx<{ before_status: string | null; after_status: string | null }[]>`
    select before ->> 'status' as before_status, after ->> 'status' as after_status
    from app.core_audit_log
    where operation_id = ${saved.operationId}::uuid
      and subject = 'sales.order'
      and record_id = ${saved.recordId}::uuid
    order by id desc
    limit 1
  `;
  if (!entry?.after_status || entry.before_status === entry.after_status) return;
  const [operation] = await tx<{ kind: string }[]>`
    select kind from app.core_operations where id = ${saved.operationId}::uuid
  `;
  if (!operation || operation.kind === "undo") return;
  const [order] = await tx<{ number: string; customer_id: string }[]>`
    select number, customer_id::text from app.sales_orders where id = ${saved.recordId}::uuid
  `;
  if (!order) return;
  const base = { orderId: saved.recordId, reference: order.number, operationId: saved.operationId };

  if (entry.after_status === "sent" && entry.before_status === "draft") {
    await emit("sales.quotation.sent", { ...base, customerId: order.customer_id }, context);
  } else if (entry.after_status === "confirmed") {
    await emit(
      "sales.order.confirmed",
      { ...base, lines: await stockLinesOf(tx, base.orderId) },
      context,
    );
  } else if (entry.after_status === "cancelled") {
    await emit("sales.order.cancelled", base, context);
  }
}

/**
 * `sales.delivery.validated` when a draft delivery note is validated: inventory takes its product
 * lines out of the warehouse and ends their reservation by the order, in the same operation.
 */
export async function onDeliverySaved(
  saved: RecordSavedEvent,
  context: EmitContext | undefined,
  emit: Emit,
): Promise<void> {
  if (saved.action === "create" || !isWriteContext(context)) return;
  const { tx } = context;
  const [entry] = await tx<{ before_status: string | null; after_status: string | null }[]>`
    select before ->> 'status' as before_status, after ->> 'status' as after_status
    from app.core_audit_log
    where operation_id = ${saved.operationId}::uuid
      and subject = 'sales.delivery'
      and record_id = ${saved.recordId}::uuid
    order by id desc
    limit 1
  `;
  if (entry?.after_status !== "validated" || entry.before_status === "validated") return;
  const [operation] = await tx<{ kind: string }[]>`
    select kind from app.core_operations where id = ${saved.operationId}::uuid
  `;
  if (!operation || operation.kind === "undo") return;
  const delivery = await readDelivery(tx, saved.recordId);
  if (!delivery) return;
  const lines = (await readDeliveryLines(tx, delivery.id))
    .filter((line) => line.productId !== null)
    .map((line) => ({ productId: line.productId as string, quantity: line.quantity / 1000 }));
  await emit(
    "sales.delivery.validated",
    {
      deliveryId: delivery.id,
      orderId: delivery.orderId,
      reference: delivery.number,
      lines,
      operationId: saved.operationId,
    },
    context,
  );
}
