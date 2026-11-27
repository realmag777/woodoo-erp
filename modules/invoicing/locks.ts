// The answer to the sales module's filter `sales.order.locked_reason` (stage 5b): once an order has
// an invoice — a draft or issued — it may no longer be cancelled, nor an operation on it undone
// (DIRECTRICES 3.6, 9.2). Asked inside the caller's transaction; a definer function sees the
// invoice whoever asks, so the lock holds for people who do not read invoices too.
import "server-only";

import type { EmitContext } from "@/core/hooks";
import type { Tx } from "@/core/db";

import { orderLockedReason } from "./invoices";

export async function lockedReasonOfOrder(
  current: string | null,
  orderId: string,
  context: EmitContext,
): Promise<string | null> {
  if (current) return current;
  const tx = context.tx;
  if (typeof tx !== "function") return null;
  return orderLockedReason(tx as Tx, orderId);
}
