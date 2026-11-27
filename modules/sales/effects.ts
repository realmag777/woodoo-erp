// The stock impact in the preview of "Confirm" (docs/design.md 13.1, filter
// `changes.preview.side_effects`): for each order the change set confirms, inventory's public API
// computes what reserving its product lines does to each product's available stock — "available
// 3 → −2" — flagged when it goes below zero (allowed: the order may still be confirmed). Runs
// inside the preview's transaction, as the actor; writes nothing. And the refusal of an undo that
// would change an order locked by another module (the filter `sales.order.locked_reason`).
import "server-only";

import type { EmitContext, PreviewSideEffect, PreviewTarget } from "@/core/hooks";
import { isWriteContext } from "@/core/records";
import { ChangeError } from "@/core/changes";
import type { Actor, Tx } from "@/core/db";
import type { InventoryApi } from "@/modules/inventory/api";

import { stockLinesOf } from "./orders";
import { DELIVERY_LINE_SUBJECT, DELIVERY_SUBJECT, LINE_SUBJECT, ORDER_SUBJECT } from "./models";

/** Pure: the preview lines of a stock impact (i18n keys of the module's catalog). */
export function impactEffects(
  impacts: Awaited<ReturnType<InventoryApi["stockImpact"]>>,
): PreviewSideEffect[] {
  return impacts.map((impact) => ({
    messageKey: impact.negative ? "sales.confirm.stockNegative" : "sales.confirm.stock",
    params: {
      product: impact.name,
      before: Number(impact.available),
      after: Number(impact.after),
      unit: impact.unit,
    },
    subject: "inventory.product",
    recordId: impact.productId,
  }));
}

function contextOf(context: EmitContext): { tx: Tx; actor: Actor } | null {
  if (isWriteContext(context)) return context;
  const { tx, actor } = context as { tx?: unknown; actor?: unknown };
  return typeof tx === "function" && typeof actor === "object" && actor !== null
    ? { tx: tx as Tx, actor: actor as Actor }
    : null;
}

export async function confirmEffects(
  effects: readonly PreviewSideEffect[],
  target: PreviewTarget,
  context: EmitContext,
  inventory: () => InventoryApi,
): Promise<readonly PreviewSideEffect[]> {
  if (target.kind !== "sales_confirm") return effects;
  const open = contextOf(context);
  if (!open) return effects;
  const confirmed = target.items.filter(
    (item) => item.subject === ORDER_SUBJECT && item.id && item.values.status === "confirmed",
  );
  const added: PreviewSideEffect[] = [];
  for (const item of confirmed) {
    const lines = await stockLinesOf(open.tx, item.id as string);
    added.push(...impactEffects(await inventory().stockImpact(open.actor, lines)));
  }
  return [...effects, ...added];
}

/** Why an order is locked (filter `sales.order.locked_reason`, answered by invoicing). */
export type LockedReason = (
  orderId: string,
  context: { readonly tx: Tx; readonly actor: Actor },
) => Promise<string | null>;

/**
 * An undo that would change a locked order — the order itself, its lines or its delivery notes —
 * is refused at its preview with the lock's reason (Simplifications: "refused when an invoice
 * exists"; DIRECTRICES 3.6, 9.2).
 */
export async function undoLockEffects(
  effects: readonly PreviewSideEffect[],
  target: PreviewTarget,
  context: EmitContext,
  lockedReason: LockedReason,
): Promise<readonly PreviewSideEffect[]> {
  if (target.kind !== "undo") return effects;
  const open = contextOf(context);
  if (!open) return effects;
  const ids = (subject: string) =>
    target.items
      .filter((item) => item.subject === subject && item.id)
      .map((item) => item.id as string);
  const [orders, lines, deliveries, deliveryLines] = [
    ids(ORDER_SUBJECT),
    ids(LINE_SUBJECT),
    ids(DELIVERY_SUBJECT),
    ids(DELIVERY_LINE_SUBJECT),
  ];
  if (orders.length + lines.length + deliveries.length + deliveryLines.length === 0) return effects;
  const rows = await open.tx<{ order_id: string }[]>`
    select unnest(${orders}::uuid[])::text as order_id
    union select order_id::text from app.sales_order_lines where id = any(${lines}::uuid[])
    union select order_id::text from app.sales_deliveries where id = any(${deliveries}::uuid[])
    union select d.order_id::text from app.sales_delivery_lines dl
      join app.sales_deliveries d on d.id = dl.delivery_id
      where dl.id = any(${deliveryLines}::uuid[])
  `;
  for (const { order_id: orderId } of rows) {
    const reason = await lockedReason(orderId, open);
    if (reason) throw new ChangeError("undo_refused", { reason, subject: ORDER_SUBJECT });
  }
  return effects;
}
