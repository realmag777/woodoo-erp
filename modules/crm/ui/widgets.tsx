// The crm dashboard widgets (slot `dashboard.widgets`, docs/design.md 11.6): "Open deals" (a KPI:
// their total expected value and how many) and "My overdue activities" (a list of the oldest
// five). Each streams and fails on its own; the slot shows each only to people who read its model,
// and the query checks again.
import { AlertCircle } from "lucide-react";
import Link from "next/link";

import type { Actor } from "@/core/db";
import { viewContext } from "@/core/views/format";

import { myOverdueActivities, openDeals } from "../widgets";

const card = "flex h-full flex-col gap-2 rounded-lg border border-border bg-card p-4";
const more =
  "mt-auto self-start rounded-sm text-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

export async function OpenDealsWidget({ actor }: { actor: Actor }) {
  const [context, summary] = await Promise.all([viewContext(), openDeals(actor)]);
  if (!summary) return null;
  const { t, formatters } = context;
  return (
    <section aria-labelledby="widget-open-deals" className={card}>
      <h2 id="widget-open-deals" className="text-sm text-muted-foreground">
        {t("crm.widgets.openDeals.title")}
      </h2>
      <p className="text-3xl font-semibold tabular-nums">{formatters.money(summary.value)}</p>
      <p className="text-xs text-muted-foreground">
        {t("crm.widgets.openDeals.count", { count: summary.count })}
      </p>
      <Link href="/crm/pipeline" className={more}>
        {t("crm.widgets.viewAll")}
      </Link>
    </section>
  );
}

export async function MyOverdueWidget({ actor }: { actor: Actor }) {
  const [context, overdue] = await Promise.all([viewContext(), myOverdueActivities(actor)]);
  if (!overdue) return null;
  const { t, formatters } = context;
  return (
    <section aria-labelledby="widget-my-overdue" className={card}>
      <h2 id="widget-my-overdue" className="text-sm text-muted-foreground">
        {t("crm.widgets.myOverdue.title")}
      </h2>
      <p
        className={`flex items-center gap-2 text-3xl font-semibold tabular-nums ${overdue.count > 0 ? "text-danger" : ""}`}
      >
        {overdue.count > 0 ? <AlertCircle aria-hidden="true" className="size-6" /> : null}
        {formatters.number(overdue.count)}
      </p>
      {overdue.items.length === 0 ? (
        <p className="text-xs text-muted-foreground">{t("crm.widgets.myOverdue.none")}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {overdue.items.map((item) => (
            <li key={item.id} className="flex min-h-10 items-center gap-3 py-1 text-sm">
              <Link
                href={`/crm/activities/${item.id}`}
                className="min-w-0 flex-1 truncate rounded-sm hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                {item.title}
              </Link>
              <span className="shrink-0 text-xs text-danger tabular-nums">
                {formatters.dateTime(item.due)}
              </span>
            </li>
          ))}
        </ul>
      )}
      <Link href="/crm/activities/mine" className={more}>
        {t("crm.widgets.viewAll")}
      </Link>
    </section>
  );
}
