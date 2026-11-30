// The invoicing dashboard widgets (slot `dashboard.widgets`, docs/design.md 11.6): "Pendiente de
// cobro" (a KPI: what issued invoices still owe and how many, the overdue part in danger with its
// icon) and "Facturado este mes" (the taxable base invoiced this month, net of rectifying
// invoices). Each streams and fails on its own; the slot shows them only to people who read
// invoices, and the queries check again.
import { AlertCircle } from "lucide-react";
import Link from "next/link";

import type { Actor } from "@/core/db";
import { viewContext } from "@/core/views/format";

import { INVOICE_PATH } from "../models";
import { monthRevenue, receivables } from "../widgets";

const card = "flex h-full flex-col gap-2 rounded-lg border border-border bg-card p-4";
const more =
  "mt-auto self-start rounded-sm text-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

export async function ReceivablesWidget({ actor }: { actor: Actor }) {
  const [context, summary] = await Promise.all([viewContext(), receivables(actor)]);
  if (!summary) return null;
  const { t, formatters } = context;
  return (
    <section aria-labelledby="widget-receivables" className={card} data-testid="widget-receivables">
      <h2 id="widget-receivables" className="text-sm text-muted-foreground">
        {t("invoicing.widgets.receivables.title")}
      </h2>
      <p className="text-3xl font-semibold tabular-nums" data-testid="receivables-amount">
        {formatters.money(summary.unpaid.amount)}
      </p>
      <p className="text-xs text-muted-foreground" data-testid="receivables-count">
        {t("invoicing.widgets.receivables.count", { count: summary.unpaid.count })}
      </p>
      <p
        className={`flex items-center gap-1 text-sm tabular-nums ${summary.overdue.count > 0 ? "text-danger" : "text-muted-foreground"}`}
        data-testid="receivables-overdue"
      >
        {summary.overdue.count > 0 ? <AlertCircle aria-hidden="true" className="size-4" /> : null}
        {t("invoicing.widgets.receivables.overdue", {
          count: summary.overdue.count,
          amount: formatters.money(summary.overdue.amount),
        })}
      </p>
      {summary.refunds.count > 0 ? (
        <Link
          href={`${INVOICE_PATH}?f[state][in]=refund_due`}
          className="rounded-sm text-sm font-medium text-danger tabular-nums underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          data-testid="receivables-refunds"
        >
          {t("invoicing.widgets.receivables.refunds", {
            amount: formatters.money(summary.refunds.amount),
          })}
        </Link>
      ) : null}
      <Link href={`${INVOICE_PATH}?f[state][in]=overdue`} className={more}>
        {t("invoicing.widgets.viewOverdue")}
      </Link>
    </section>
  );
}

export async function MonthRevenueWidget({ actor }: { actor: Actor }) {
  const [context, revenue] = await Promise.all([viewContext(), monthRevenue(actor)]);
  if (!revenue) return null;
  const { t, formatters } = context;
  return (
    <section aria-labelledby="widget-month-revenue" className={card} data-testid="widget-revenue">
      <h2 id="widget-month-revenue" className="text-sm text-muted-foreground">
        {t("invoicing.widgets.revenue.title")}
      </h2>
      <p className="text-3xl font-semibold tabular-nums" data-testid="revenue-amount">
        {formatters.money(revenue.amount)}
      </p>
      <p className="text-xs text-muted-foreground">
        {t("invoicing.widgets.revenue.count", { count: revenue.count })}
      </p>
      <Link href={INVOICE_PATH} className={more}>
        {t("invoicing.widgets.viewAll")}
      </Link>
    </section>
  );
}
