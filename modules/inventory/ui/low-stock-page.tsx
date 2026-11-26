// Low stock (manifest page /inventory/low-stock, SPEC): active products whose available stock is
// below their minimum, the largest shortfall first — each with its available stock, minimum and
// shortfall, linked to the product. Read as the person (read on products; RLS). A table from
// 768 px, cards below.
import Link from "next/link";

import { EmptyState } from "@/core/views/states";
import type { ModulePageProps } from "@/core/views/module-page";

import { lowStock } from "../low-stock";

export default async function LowStockPage({ actor, context }: ModulePageProps) {
  const { t, formatters } = context;
  const result = await lowStock(actor);
  const items = result?.items ?? [];
  const amount = (thousandths: number, unit: string) =>
    `${formatters.number(thousandths / 1000)} ${t(`inventory.units.${unit}`)}`;
  const link =
    "rounded-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

  return (
    <section aria-labelledby="low-stock-title" className="flex min-w-0 flex-col gap-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h1 id="low-stock-title" className="text-xl font-semibold tracking-[-0.01em] md:text-2xl">
          {t("inventory.lowStock.title")}
        </h1>
        <span className="text-sm text-muted-foreground tabular-nums">
          {formatters.number(result?.count ?? 0)}
        </span>
      </div>
      <p className="text-sm text-muted-foreground">{t("inventory.lowStock.description")}</p>
      {items.length === 0 ? (
        <EmptyState
          title={t("inventory.lowStock.emptyTitle")}
          text={t("inventory.lowStock.emptyText")}
        />
      ) : (
        <>
          <div className="hidden overflow-x-auto rounded-lg border border-border bg-card md:block">
            <table className="w-full border-collapse text-sm">
              <caption className="sr-only">{t("inventory.lowStock.title")}</caption>
              <thead className="border-b border-border text-left">
                <tr>
                  <th scope="col" className="px-3 py-2 font-medium">
                    {t("inventory.product.fields.sku")}
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    {t("inventory.product.fields.name")}
                  </th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">
                    {t("inventory.stock.available")}
                  </th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">
                    {t("inventory.stock.minimum")}
                  </th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">
                    {t("inventory.lowStock.shortfall")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={item.id} className="h-10 border-b border-border last:border-b-0">
                    <td className="px-3 py-2 tabular-nums">{item.sku}</td>
                    <td className="px-3 py-2">
                      <Link href={`/inventory/products/${item.id}?tab=stock`} className={link}>
                        {item.name}
                      </Link>
                    </td>
                    <td className="px-3 py-2 text-right text-danger tabular-nums">
                      {amount(item.available, item.unit)}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {amount(item.minimum, item.unit)}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {amount(item.minimum - item.available, item.unit)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-card md:hidden">
            {items.map((item) => (
              <li key={item.id} className="flex flex-col gap-1 px-3 py-3">
                <Link href={`/inventory/products/${item.id}?tab=stock`} className={link}>
                  {item.name}
                </Link>
                <span className="text-xs text-muted-foreground">
                  {t("inventory.lowStock.card", {
                    sku: item.sku,
                    available: amount(item.available, item.unit),
                    minimum: amount(item.minimum, item.unit),
                  })}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
