// The invoice of a sales order, on the order's page (slot `record.sales.order.actions`): a link to
// it once it exists, else "Create invoice" for an order that may be invoiced (confirmed or
// (partially) delivered, with lines) and people who may make one — write on invoices and their
// lines, and write on orders (the sales API's check). The order is read through the sales module's
// public API, as the signed-in person; the command checks everything again.
import Link from "next/link";
import { FileText } from "lucide-react";

import { requireUser } from "@/core/auth/session";
import { withActor } from "@/core/db";
import { can } from "@/core/permissions/can";
import { buttonVariants } from "@/core/ui/button";
import { viewContext } from "@/core/views/format";
import type { RecordSlotProps } from "@/core/views/module-page";
import { salesApi } from "@/modules/sales/api";

import { invoiceOfOrder } from "../invoices";
import { INVOICE_LINE_SUBJECT, INVOICE_PATH, INVOICE_SUBJECT } from "../models";

import { CreateInvoice } from "./create-invoice";

const invoiceable = new Set(["confirmed", "partially_delivered", "delivered"]);

export default async function OrderInvoice({ recordId, actions }: RecordSlotProps) {
  const [{ actor }, context] = await Promise.all([requireUser(), viewContext()]);
  const invoice = await withActor(actor, (tx) => invoiceOfOrder(tx, recordId));
  if (invoice) {
    return (
      <Link
        href={`${INVOICE_PATH}/${invoice.id}`}
        className={buttonVariants({ variant: "outline" })}
        data-testid="order-invoice"
      >
        <FileText aria-hidden="true" />
        {context.t("invoicing.fromOrder.view", { reference: invoice.reference })}
      </Link>
    );
  }
  if (!actions.command) return null;
  const [writeInvoices, writeLines, writeOrders] = await Promise.all([
    can(actor, INVOICE_SUBJECT, "write"),
    can(actor, INVOICE_LINE_SUBJECT, "write"),
    can(actor, "sales.order", "write"),
  ]);
  if (!writeInvoices || !writeLines || !writeOrders) return null;
  const order = await salesApi.getOrderForInvoice(actor, recordId).catch(() => null);
  if (!order || !invoiceable.has(order.status) || order.lines.length === 0) return null;
  return <CreateInvoice orderId={order.id} actions={actions} />;
}
