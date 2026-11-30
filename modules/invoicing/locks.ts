// The answers to the sales module's filters: `sales.order.locked_reason` (stage 5b): once an order has
// an invoice — a draft or issued — it may no longer be cancelled, nor an operation on it undone
// (DIRECTRICES 3.6, 9.2). Asked inside the caller's transaction; a definer function sees the
// invoice whoever asks, so the lock holds for people who do not read invoices too.
import "server-only";

import type { EmitContext } from "@/core/hooks";
import type { Actor, Tx } from "@/core/db";

import { can } from "@/core/permissions/can";

import { invoicedOfOrder, orderLockedReason } from "./invoices";
import { INVOICE_SUBJECT } from "./models";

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

/**
 * The answer to `sales.order.invoiced_quantities`: each invoiced line of the order on ordinary
 * invoices (drafts included), in thousandths — only for people who read invoices (else nothing is
 * said; a line not listed is not invoiced).
 */
export async function invoicedQuantitiesOfOrder(
  current: Readonly<Record<string, number>> | null,
  orderId: string,
  context: EmitContext,
): Promise<Readonly<Record<string, number>> | null> {
  const tx = context.tx;
  const actor = context.actor as Actor | undefined;
  if (current || typeof tx !== "function" || !actor) return current;
  if (!(await can(actor, INVOICE_SUBJECT, "read"))) return current;
  return Object.fromEntries(await invoicedOfOrder(tx as Tx, orderId));
}
