// The "Ajuste de stock" entry of the slot `record.inventory.product.actions` (a server component):
// for a stockable product, reads its level in the main warehouse as the signed-in person (the
// slot already checked write on stock moves; RLS reads the moves) and renders the dialog with the
// quantity and the stock's version it shows. Services have no stock: no button.
import { requireUser } from "@/core/auth/session";
import { withActor } from "@/core/db";
import { viewContext } from "@/core/views/format";
import type { RecordSlotProps } from "@/core/views/module-page";

import { readLevel, readProduct, WHOLE_UNITS } from "../stock";

import { AdjustStock } from "./adjust-stock";

export default async function AdjustStockSlot({ recordId, actions }: RecordSlotProps) {
  if (!actions.command) return null;
  const [{ actor }, context] = await Promise.all([requireUser(), viewContext()]);
  const found = await withActor(actor, async (tx) => {
    const product = await readProduct(tx, recordId);
    if (!product || product.kind === "service") return null;
    return { product, level: await readLevel(tx, product.id) };
  });
  if (!found) return null;
  const { product, level } = found;
  const onHand = `${context.formatters.number(level.onHand / 1000)} ${context.t(`inventory.units.${product.unit}`)}`;
  return (
    <AdjustStock
      productId={product.id}
      productName={product.name}
      onHandText={onHand}
      version={String(level.moves)}
      whole={WHOLE_UNITS.includes(product.unit)}
      actions={actions}
    />
  );
}
