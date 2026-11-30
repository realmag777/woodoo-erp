// What undoing a stock move does to the stock, in words (user testing round 1, Lucía 07; filter
// `changes.preview.side_effects`). A move is append-only: its undo writes the opposite move, so a
// table of "restored" values says nothing. The preview says the effect instead: "Stock de Tacos de
// nailon 8 mm: 50 → 9 ud" (on hand: in, out, adjustment) or "Reservado de …" (reservation,
// release), read inside the preview's transaction as the actor; writes nothing.
import "server-only";

import type { Actor, Tx } from "@/core/db";
import type { EmitContext, PreviewSideEffect, PreviewTarget } from "@/core/hooks";
import { isWriteContext } from "@/core/records";

import { isMoveKind, STOCK_MOVE_SUBJECT } from "./moves";
import { readLevel, readProduct } from "./stock";

const units = new Set(["ud", "kg", "l", "m", "h"]);

function contextOf(context: EmitContext): { tx: Tx; actor: Actor } | null {
  if (isWriteContext(context)) return context;
  const { tx, actor } = context as { tx?: unknown; actor?: unknown };
  return typeof tx === "function" && typeof actor === "object" && actor !== null
    ? { tx: tx as Tx, actor: actor as Actor }
    : null;
}

/** The change in thousandths a planned compensating move makes, by product, warehouse and level. */
export function plannedStockChanges(
  target: PreviewTarget,
): { product: string; warehouse: string; level: "onHand" | "reserved"; delta: number }[] {
  const totals = new Map<
    string,
    { product: string; warehouse: string; level: "onHand" | "reserved"; delta: number }
  >();
  for (const item of target.items) {
    if (item.subject !== STOCK_MOVE_SUBJECT || item.op !== "create") continue;
    // Planned values are stored columns (product_id); a change set's own, field keys.
    const values = item.values;
    const product = values.product_id ?? values.product;
    const warehouse = values.warehouse_id ?? values.warehouse;
    const { kind, quantity } = values;
    const amount = Number(quantity);
    if (typeof product !== "string" || typeof warehouse !== "string") continue;
    if (!isMoveKind(kind) || !Number.isFinite(amount)) continue;
    const level = kind === "reservation" || kind === "release" ? "reserved" : "onHand";
    const key = `${product}:${warehouse}:${level}`;
    const found = totals.get(key) ?? { product, warehouse, level, delta: 0 };
    totals.set(key, { ...found, delta: found.delta + Math.round(amount * 1000) });
  }
  return [...totals.values()].filter((change) => change.delta !== 0);
}

export async function undoStockEffects(
  effects: readonly PreviewSideEffect[],
  target: PreviewTarget,
  context: EmitContext,
): Promise<readonly PreviewSideEffect[]> {
  if (target.kind !== "undo") return effects;
  const changes = plannedStockChanges(target);
  const open = contextOf(context);
  if (changes.length === 0 || !open) return effects;
  const added: PreviewSideEffect[] = [];
  for (const change of changes) {
    const product = await readProduct(open.tx, change.product);
    if (!product) continue;
    const level = await readLevel(open.tx, change.product, change.warehouse);
    const before = change.level === "onHand" ? level.onHand : level.reserved;
    added.push({
      messageKey: change.level === "onHand" ? "inventory.undo.stock" : "inventory.undo.reserved",
      params: {
        product: product.name,
        before: before / 1000,
        after: (before + change.delta) / 1000,
        unit: units.has(product.unit) ? product.unit : "other",
      },
      subject: "inventory.product",
      recordId: product.id,
    });
  }
  return [...effects, ...added];
}
