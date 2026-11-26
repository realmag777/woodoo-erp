// The product page's "Stock" tab (slot `record.inventory.product.tabs`, docs/design.md 11.3): the
// levels in the main warehouse — on hand, reserved, available and the minimum — and the history of
// the product's moves (the core's related list of stock moves, newest first, "View all" opens the
// moves list filtered by the product). Services have no stock: the tab says so.
import { withActor } from "@/core/db";
import type { RecordTabProps } from "@/core/views/record/record-view";
import { RelatedList } from "@/core/views/related-list";

import { readLevel, readProduct } from "../stock";

export async function ProductStockTab(props: RecordTabProps) {
  const { actor, recordId, context } = props;
  const { t, formatters } = context;
  const found = await withActor(actor, async (tx) => {
    const product = await readProduct(tx, recordId);
    if (!product) return null;
    return {
      product,
      level: product.kind === "service" ? null : await readLevel(tx, product.id),
    };
  });
  if (!found) return null;
  const { product, level } = found;
  if (!level) {
    return <p className="text-sm text-muted-foreground">{t("inventory.stock.service")}</p>;
  }
  const unit = t(`inventory.units.${product.unit}`);
  const amount = (thousandths: number) => `${formatters.number(thousandths / 1000)} ${unit}`;
  const low = product.minStock !== null && level.available < product.minStock;
  const figures = [
    { key: "onHand", value: amount(level.onHand) },
    { key: "reserved", value: amount(level.reserved) },
    { key: "available", value: amount(level.available), alert: low },
    {
      key: "minimum",
      value: product.minStock === null ? "—" : amount(product.minStock),
    },
  ];
  return (
    <>
      <section aria-labelledby="stock-levels" className="flex flex-col gap-3">
        <h2 id="stock-levels" className="text-lg font-semibold">
          {t("inventory.stock.levels")}
        </h2>
        <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {figures.map((figure) => (
            <div
              key={figure.key}
              className="flex flex-col gap-1 rounded-lg border border-border bg-card p-3"
              data-testid={`stock-${figure.key}`}
            >
              <dt className="text-xs text-muted-foreground">
                {t(`inventory.stock.${figure.key}`)}
              </dt>
              <dd
                className={`text-lg font-semibold tabular-nums ${figure.alert ? "text-danger" : ""}`}
              >
                {figure.value}
              </dd>
            </div>
          ))}
        </dl>
        {low ? <p className="text-sm text-danger">{t("inventory.stock.belowMinimum")}</p> : null}
      </section>
      <RelatedList
        {...props}
        subject="inventory.stock_move"
        field="product"
        title="inventory.tabs.moves"
      />
    </>
  );
}
