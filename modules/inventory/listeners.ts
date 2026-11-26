// What stock does when a sales document changes (SPEC: the order reserves, its cancellation
// releases, the delivery note issues). Registered by inventory with `on()` for the sales events
// it declares in hooks.ts; they fire once the sales module exists (stage 5). Each runs inside the
// sales write's transaction and operation (the context the handler receives), so the moves commit
// with the document or not at all, and are undone with it (the opposite moves).
import "server-only";

import type { EmitContext } from "@/core/hooks";
import { isWriteContext, type WriteContext } from "@/core/records";

import type {
  StockLine,
  SalesDeliveryValidatedEvent,
  SalesOrderCancelledEvent,
  SalesOrderConfirmedEvent,
} from "./hooks";
import { issue, release, reservationsOf, reserve } from "./stock";

function writeContext(context: EmitContext | undefined): WriteContext {
  // Sales documents emit these from their write: a handler without its transaction would write
  // the moves outside the document's operation.
  if (!isWriteContext(context)) throw new Error("sales events must carry their write context");
  return context;
}

const orderSource = (orderId: string) => ({ subject: "sales.order", id: orderId });

/**
 * Lines in product order: every move takes its product's stock lock, so two documents moving the
 * same products take the locks in the same order and never deadlock (carried over from 4a).
 */
function byProduct(lines: readonly StockLine[]): StockLine[] {
  return [...lines].sort((a, b) =>
    a.productId < b.productId ? -1 : a.productId > b.productId ? 1 : 0,
  );
}

/** `sales.order.confirmed`: one reservation per line. */
export async function onOrderConfirmed(
  event: SalesOrderConfirmedEvent,
  context: EmitContext | undefined,
): Promise<void> {
  const write = writeContext(context);
  for (const line of byProduct(event.lines)) {
    await reserve(write, {
      productId: line.productId,
      quantity: line.quantity,
      source: orderSource(event.orderId),
      reason: event.reference,
    });
  }
}

/** `sales.order.cancelled`: release everything the order still holds reserved. */
export async function onOrderCancelled(
  event: SalesOrderCancelledEvent,
  context: EmitContext | undefined,
): Promise<void> {
  const write = writeContext(context);
  const source = orderSource(event.orderId);
  for (const held of await reservationsOf(write.tx, source)) {
    await release(write, { productId: held.productId, source, reason: event.reference });
  }
}

/**
 * `sales.delivery.validated`: per line, the order's reservation ends (at most what it still
 * holds) and the quantity leaves the warehouse (an `out` move of the delivery note).
 */
export async function onDeliveryValidated(
  event: SalesDeliveryValidatedEvent,
  context: EmitContext | undefined,
): Promise<void> {
  const write = writeContext(context);
  for (const line of byProduct(event.lines)) {
    await release(write, {
      productId: line.productId,
      quantity: line.quantity,
      source: orderSource(event.orderId),
      reason: event.reference,
    });
    await issue(write, {
      productId: line.productId,
      quantity: line.quantity,
      source: { subject: "sales.delivery", id: event.deliveryId },
      reason: event.reference,
    });
  }
}
