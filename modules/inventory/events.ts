// The inventory module's domain events (SPEC, manifest `webhookEvents`), emitted from the core's
// `record.inventory.stock_move.saved` inside the write's transaction, so each commits — and
// reaches the outbox for webhooks — with the move that caused it, or not at all (DIRECTRICES 1.4).
// Every created move counts: an adjustment, a sales document's move, an undo's opposite move.
// - `inventory.stock.moved` for every move, with the levels after it;
// - `inventory.stock.low` when the move takes the product's available stock from at or above its
//   minimum to below it: once on the crossing, not again while it stays below.
import "server-only";

import type { EmitContext, EventName, EventPayload, RecordSavedEvent } from "@/core/hooks";
import { isWriteContext } from "@/core/records";

import { isMoveKind, levelDelta, quantityText, toThousandths } from "./moves";
import { readLevel, readProduct } from "./stock";

export type Emit = <N extends EventName>(
  event: N,
  payload: EventPayload<N>,
  context?: EmitContext,
) => Promise<void>;

/** Pure: whether a change of available stock crosses below the minimum (thousandths). */
export function crossesBelow(before: number, after: number, minimum: number | null): boolean {
  return minimum !== null && before >= minimum && after < minimum;
}

export async function onStockMoveSaved(
  saved: RecordSavedEvent,
  context: EmitContext | undefined,
  emit: Emit,
): Promise<void> {
  if (saved.action !== "create" || !isWriteContext(context)) return;
  const { tx } = context;
  const [move] = await tx<
    {
      product_id: string;
      warehouse_id: string;
      kind: string;
      quantity: string;
      source_subject: string | null;
      source_id: string | null;
      reverses_move_id: string | null;
    }[]
  >`
    select product_id::text, warehouse_id::text, kind, quantity::text, source_subject,
      source_id::text, reverses_move_id::text
    from app.inventory_stock_moves
    where id = ${saved.recordId}::uuid
  `;
  if (!move || !isMoveKind(move.kind)) return;
  const quantity = toThousandths(move.quantity) ?? 0;
  const level = await readLevel(tx, move.product_id, move.warehouse_id);
  await emit(
    "inventory.stock.moved",
    {
      moveId: saved.recordId,
      productId: move.product_id,
      warehouseId: move.warehouse_id,
      kind: move.kind,
      quantity: quantityText(quantity),
      onHand: quantityText(level.onHand),
      reserved: quantityText(level.reserved),
      available: quantityText(level.available),
      source:
        move.source_subject && move.source_id
          ? { subject: move.source_subject, id: move.source_id }
          : null,
      reversesMoveId: move.reverses_move_id,
      operationId: saved.operationId,
    },
    context,
  );

  const product = await readProduct(tx, move.product_id);
  const before = level.available - levelDelta(move.kind, quantity).available;
  if (!product || !crossesBelow(before, level.available, product.minStock)) return;
  await emit(
    "inventory.stock.low",
    {
      productId: move.product_id,
      warehouseId: move.warehouse_id,
      available: quantityText(level.available),
      minimum: quantityText(product.minStock ?? 0),
      operationId: saved.operationId,
    },
    context,
  );
}
