// The invoices of a sales order, on the order's page (slot `record.sales.order.actions`): a link to
// each one, and "Create invoice" while something is left to invoice (round 1, J01: what was
// delivered and not yet invoiced, or what was ordered before any delivery) for an order that may
// be invoiced (confirmed or (partially) delivered) and people who may make one — write on invoices
// and their lines, and write on orders (the sales API's check). The order is read through the
// sales module's public API, as the signed-in person; the command checks everything again. Each
// link names the invoice's state (a cancelled one shows it, round 2 J06); "Create invoice" first
// says what it will bill and the total (round 2 C02).
import Link from "next/link";
import { FileText } from "lucide-react";

import { requireUser } from "@/core/auth/session";
import { withActor, type Actor } from "@/core/db";
import { can } from "@/core/permissions/can";
import { buttonVariants } from "@/core/ui/button";
import { viewContext } from "@/core/views/format";
import type { RecordSlotProps } from "@/core/views/module-page";
import { inventoryApi, withUnit } from "@/modules/inventory/api";
import { salesApi } from "@/modules/sales/api";

import { draftSummary, invoicesOfOrder, orderBillable, type DraftSummary } from "../invoices";
import { isInvoiceState } from "../lib/status";
import { INVOICE_LINE_SUBJECT, INVOICE_PATH, INVOICE_SUBJECT } from "../models";

import { CreateInvoice } from "./create-invoice";

const invoiceable = new Set(["confirmed", "partially_delivered", "delivered"]);

export default async function OrderInvoice({ recordId, actions }: RecordSlotProps) {
  const [{ actor }, context] = await Promise.all([requireUser(), viewContext()]);
  const invoices = await withActor(actor, (tx) => invoicesOfOrder(tx, recordId));
  const links = invoices.map((invoice) => (
    <Link
      key={invoice.id}
      href={`${INVOICE_PATH}/${invoice.id}`}
      className={buttonVariants({ variant: "outline" })}
      data-testid="order-invoice"
    >
      <FileText aria-hidden="true" />
      {isInvoiceState(invoice.state)
        ? context.t("invoicing.fromOrder.viewState", {
            reference: invoice.reference,
            state: context.t(`invoicing.invoice.states.${invoice.state}`),
          })
        : context.t("invoicing.fromOrder.view", { reference: invoice.reference })}
    </Link>
  ));
  const summary = await billableSummary(actor, recordId, actions);
  const f = context.formatters;
  // "3,25 kg" in what will be invoiced (round 2, C10).
  const units = summary
    ? await inventoryApi.productUnits(
        actor,
        summary.lines.flatMap((line) => (line.product ? [line.product] : [])),
      )
    : new Map<string, string>();
  return (
    <>
      {links}
      {summary ? (
        <CreateInvoice
          orderId={recordId}
          actions={actions}
          delivered={summary.delivered}
          lines={summary.lines.map((line) => ({
            description: line.description,
            quantity: withUnit(
              f.number(line.quantity / 1000, { maximumFractionDigits: 3 }),
              line.product ? units.get(line.product) : undefined,
              context.label,
            ),
          }))}
          total={f.money(summary.total)}
        />
      ) : null}
    </>
  );
}

/** What "Create invoice" would bill, or null when it is not offered. */
async function billableSummary(
  actor: Actor,
  orderId: string,
  actions: RecordSlotProps["actions"],
): Promise<DraftSummary | null> {
  if (!actions.command) return null;
  const [writeInvoices, writeLines, writeOrders] = await Promise.all([
    can(actor, INVOICE_SUBJECT, "write"),
    can(actor, INVOICE_LINE_SUBJECT, "write"),
    can(actor, "sales.order", "write"),
  ]);
  if (!writeInvoices || !writeLines || !writeOrders) return null;
  const found = await orderBillable(salesApi, actor, orderId).catch(() => null);
  if (!found || !invoiceable.has(found.order.status) || found.lines.length === 0) return null;
  return draftSummary(found.order, found.lines);
}
