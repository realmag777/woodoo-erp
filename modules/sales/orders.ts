// Orders of the sales module (SPEC "Ventas"): reads for the record page, and the status
// transitions — each one operation, audited and undoable (DIRECTRICES 3.6):
// - Mark as sent: a save of the status through the record service;
// - Confirm: a change set of kind `sales_confirm` (preview → token + count → apply), so the
//   preview shows the stock impact (filter `changes.preview.side_effects`, effects.ts) before
//   anything is reserved; the reservation itself is inventory's answer to `sales.order.confirmed`
//   (events.ts), written in the same operation;
// - Cancel: a save of the status (inventory releases on `sales.order.cancelled`).
// The database keeps the same transitions (app.sales_order_transition_allowed).
import "server-only";

import { withActor, type Actor, type Tx } from "@/core/db";
import type { Engine } from "@/core/engine";
import { requirePermission } from "@/core/permissions/can";
import { RecordError } from "@/core/records";
import type { ApplyResult, PreviewResult } from "@/core/changes";

import { canTransition, isOrderStatus, type OrderStatus } from "./lib/status";
import { ORDER_SUBJECT } from "./models";

export interface OrderHead {
  readonly id: string;
  readonly number: string;
  readonly status: OrderStatus;
  readonly customerId: string;
  /** The record's version (stale-write check), as the model engine computes it. */
  readonly version: string;
  /** Active lines. */
  readonly lineCount: number;
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** An order the transaction's actor may read, or null. */
export async function readOrder(tx: Tx, orderId: string): Promise<OrderHead | null> {
  if (!uuidPattern.test(orderId)) return null;
  const [row] = await tx<
    {
      id: string;
      number: string;
      status: string;
      customer_id: string;
      version: string;
      line_count: number;
    }[]
  >`
    select o.id::text, o.number, o.status, o.customer_id::text,
      ((extract(epoch from o.updated_at) * 1000000)::bigint)::text as version,
      (select count(*)::int from app.sales_order_lines l
        where l.order_id = o.id and l.deleted_at is null) as line_count
    from app.sales_orders o
    where o.id = ${orderId}::uuid
  `;
  if (!row || !isOrderStatus(row.status)) return null;
  return {
    id: row.id,
    number: row.number,
    status: row.status,
    customerId: row.customer_id,
    version: row.version,
    lineCount: row.line_count,
  };
}

/** The product lines of an order (what stock sees), in product order. */
export async function stockLinesOf(
  tx: Tx,
  orderId: string,
): Promise<{ productId: string; quantity: number }[]> {
  const rows = await tx<{ product_id: string; quantity: string }[]>`
    select product_id::text, quantity::text
    from app.sales_order_lines
    where order_id = ${orderId}::uuid and deleted_at is null and product_id is not null
    order by product_id, position, id
  `;
  return rows.map((row) => ({ productId: row.product_id, quantity: Number(row.quantity) }));
}

/**
 * Why an order may no longer be cancelled nor an operation on it undone (filter
 * `sales.order.locked_reason`, answered by invoicing once an invoice exists), or null. Asked as the
 * actor, in a transaction of its own.
 */
export function lockedReasonOf(
  engine: Engine,
  actor: Actor,
  orderId: string,
): Promise<string | null> {
  return withActor(actor, (tx) =>
    engine.modules.hooks.applyFilters(
      "sales.order.locked_reason",
      null,
      { orderId },
      { tx, actor },
    ),
  );
}

export interface TransitionInput {
  readonly orderId: string;
  /** The order's version the person saw. */
  readonly expectedVersion?: string;
}

function refused(status: OrderStatus): RecordError {
  return new RecordError(
    "invalid",
    { subject: ORDER_SUBJECT },
    {
      issues: [
        { field: "status", messageKey: "sales.errors.statusTransition", params: { status } },
      ],
    },
  );
}

/** The order as the actor reads it, checked for a move to `to`. */
async function orderFor(actor: Actor, orderId: string, to: OrderStatus): Promise<OrderHead> {
  await requirePermission(actor, ORDER_SUBJECT, "write");
  const order = await withActor(actor, (tx) => readOrder(tx, orderId));
  if (!order) throw new RecordError("not_found", { subject: ORDER_SUBJECT });
  if (!canTransition(order.status, to)) throw refused(order.status);
  return order;
}

async function saveStatus(
  engine: Engine,
  actor: Actor,
  input: TransitionInput,
  to: "sent" | "cancelled",
): Promise<{ operationId: string | null; number: string }> {
  const order = await orderFor(actor, input.orderId, to);
  if (to === "cancelled") {
    const reason = await lockedReasonOf(engine, actor, order.id);
    if (reason) {
      throw new RecordError(
        "invalid",
        { subject: ORDER_SUBJECT },
        { issues: [{ field: "status", messageKey: reason }] },
      );
    }
  }
  const result = await engine.records.save(
    actor,
    ORDER_SUBJECT,
    {
      id: order.id,
      values: { status: to },
      ...(input.expectedVersion ? { expectedVersion: input.expectedVersion } : {}),
    },
    {
      // The status is serviceOnly: only this action moves it.
      internal: true,
      summary: {
        key: to === "sent" ? "sales.operations.sent" : "sales.operations.cancelled",
        params: { order: order.number },
      },
    },
  );
  return { operationId: result.operationId, number: order.number };
}

/**
 * The preview of a cancellation (the MCP tool): the same checks as "Cancel" — the move allowed,
 * no invoice (`sales.order.locked_reason`) — as a change set of kind `sales_cancel`, applied with
 * the common `apply`; inventory releases the reservation on `sales.order.cancelled`.
 */
export async function previewCancel(
  engine: Engine,
  actor: Actor,
  input: TransitionInput,
): Promise<PreviewResult & { readonly number: string }> {
  const order = await orderFor(actor, input.orderId, "cancelled");
  const reason = await lockedReasonOf(engine, actor, order.id);
  if (reason) {
    throw new RecordError(
      "invalid",
      { subject: ORDER_SUBJECT },
      { issues: [{ field: "status", messageKey: reason }] },
    );
  }
  // A module's own kind (it writes the serviceOnly status): only through previewPlan.
  const preview = await engine.changes.previewPlan(actor, {
    subject: ORDER_SUBJECT,
    kind: "sales_cancel",
    summary: { key: "sales.operations.cancelled", params: { order: order.number } },
    unchangedOnly: true,
    requests: [
      {
        op: "update",
        subject: ORDER_SUBJECT,
        id: order.id,
        patch: { status: "cancelled" },
        ...(input.expectedVersion ? { expectedVersion: input.expectedVersion } : {}),
      },
    ],
  });
  return { ...preview, number: order.number };
}

/** "Mark as sent": draft → sent (event `sales.quotation.sent`). */
export function markSent(engine: Engine, actor: Actor, input: TransitionInput) {
  return saveStatus(engine, actor, input, "sent");
}

/** "Cancel": draft, sent or confirmed → cancelled (inventory releases the reservation). */
export function cancelOrder(engine: Engine, actor: Actor, input: TransitionInput) {
  return saveStatus(engine, actor, input, "cancelled");
}

/**
 * The preview of "Confirm": one change of the status, of kind `sales_confirm`, with the stock
 * impact among its side effects. Refused without lines. Writes nothing but the preview.
 */
export async function previewConfirm(
  engine: Engine,
  actor: Actor,
  input: TransitionInput,
): Promise<PreviewResult & { readonly number: string }> {
  const order = await orderFor(actor, input.orderId, "confirmed");
  if (order.lineCount === 0) {
    throw new RecordError(
      "invalid",
      { subject: ORDER_SUBJECT },
      { issues: [{ field: "status", messageKey: "sales.errors.noLines" }] },
    );
  }
  // A module's own kind (it writes the serviceOnly status): only through previewPlan.
  const preview = await engine.changes.previewPlan(actor, {
    subject: ORDER_SUBJECT,
    kind: "sales_confirm",
    summary: { key: "sales.operations.confirmed", params: { order: order.number } },
    // The person confirms what the preview showed: a change of the order since is refused.
    unchangedOnly: true,
    requests: [
      {
        op: "update",
        subject: ORDER_SUBJECT,
        id: order.id,
        patch: { status: "confirmed" },
        ...(input.expectedVersion ? { expectedVersion: input.expectedVersion } : {}),
      },
    ],
  });
  return { ...preview, number: order.number };
}

/** Applies a confirmation previewed by `previewConfirm` (token + exact count). */
export function applyConfirm(
  engine: Engine,
  actor: Actor,
  token: string,
  count: number,
): Promise<ApplyResult> {
  return engine.changes.apply(actor, token, count);
}
