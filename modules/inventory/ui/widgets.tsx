// The inventory dashboard widget (slot `dashboard.widgets`, docs/design.md 11.6): "Low stock" —
// how many products are below their minimum and the five largest shortfalls. It streams and fails
// on its own; the slot shows it only to people who read products, and the query checks again.
import { AlertTriangle } from "lucide-react";
import Link from "next/link";

import type { Actor } from "@/core/db";
import { viewContext } from "@/core/views/format";

import { lowStock } from "../low-stock";

const card = "flex h-full flex-col gap-2 rounded-lg border border-border bg-card p-4";
const more =
  "mt-auto self-start rounded-sm text-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

export async function LowStockWidget({ actor }: { actor: Actor }) {
  const [context, result] = await Promise.all([viewContext(), lowStock(actor, 5)]);
  if (!result) return null;
  const { t, formatters } = context;
  return (
    <section aria-labelledby="widget-low-stock" className={card} data-testid="widget-low-stock">
      <h2 id="widget-low-stock" className="text-sm text-muted-foreground">
        {t("inventory.widgets.lowStock.title")}
      </h2>
      <p
        className={`flex items-center gap-2 text-3xl font-semibold tabular-nums ${result.count > 0 ? "text-danger" : ""}`}
      >
        {result.count > 0 ? <AlertTriangle aria-hidden="true" className="size-6" /> : null}
        {formatters.number(result.count)}
      </p>
      {result.items.length === 0 ? (
        <p className="text-xs text-muted-foreground">{t("inventory.widgets.lowStock.none")}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {result.items.map((item) => (
            <li key={item.id} className="flex min-h-10 items-center gap-3 py-1 text-sm">
              <Link
                href={`/inventory/products/${item.id}?tab=stock`}
                className="min-w-0 flex-1 truncate rounded-sm hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                {item.name}
              </Link>
              <span className="shrink-0 text-xs text-danger tabular-nums">
                {t("inventory.widgets.lowStock.item", {
                  available: formatters.number(item.available / 1000),
                  minimum: formatters.number(item.minimum / 1000),
                })}
              </span>
            </li>
          ))}
        </ul>
      )}
      <Link href="/inventory/low-stock" className={more}>
        {t("inventory.widgets.viewAll")}
      </Link>
    </section>
  );
}
