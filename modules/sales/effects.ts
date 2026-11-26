// The stock impact in the preview of "Confirm" (docs/design.md 13.1, filter
// `changes.preview.side_effects`): for each order the change set confirms, inventory's public API
// computes what reserving its product lines does to each product's available stock — "available
// 3 → −2" — flagged when it goes below zero (allowed: the order may still be confirmed). Runs
// inside the preview's transaction, as the actor; writes nothing.
import "server-only";

import type { EmitContext, PreviewSideEffect, PreviewTarget } from "@/core/hooks";
import { isWriteContext } from "@/core/records";
import type { Actor, Tx } from "@/core/db";
import type { InventoryApi } from "@/modules/inventory/api";

import { stockLinesOf } from "./orders";
import { ORDER_SUBJECT } from "./models";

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
