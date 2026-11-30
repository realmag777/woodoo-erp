// The invoices of a sales order, on the order's page (slot `record.sales.order.actions`): a link to
// each one, and "Create invoice" while something is left to invoice (round 1, J01: what was
// delivered and not yet invoiced, or what was ordered before any delivery) for an order that may
// be invoiced (confirmed or (partially) delivered) and people who may make one — write on invoices
// and their lines, and write on orders (the sales API's check). The order is read through the
// sales module's public API, as the signed-in person; the command checks everything again.
import Link from "next/link";
import { FileText } from "lucide-react";

import { requireUser } from "@/core/auth/session";
import { withActor, type Actor } from "@/core/db";
import { can } from "@/core/permissions/can";
import { buttonVariants } from "@/core/ui/button";
import { viewContext } from "@/core/views/format";
import type { RecordSlotProps } from "@/core/views/module-page";
import { salesApi } from "@/modules/sales/api";

import { invoicesOfOrder, orderBillable } from "../invoices";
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
      {context.t("invoicing.fromOrder.view", { reference: invoice.reference })}
    </Link>
  ));
  const create = await mayCreate(actor, recordId, actions);
  return (
    <>
      {links}
      {create ? <CreateInvoice orderId={recordId} actions={actions} /> : null}
    </>
  );
}

async function mayCreate(
  actor: Actor,
  orderId: string,
  actions: RecordSlotProps["actions"],
): Promise<boolean> {
  if (!actions.command) return false;
  const [writeInvoices, writeLines, writeOrders] = await Promise.all([
    can(actor, INVOICE_SUBJECT, "write"),
    can(actor, INVOICE_LINE_SUBJECT, "write"),
    can(actor, "sales.order", "write"),
  ]);
  if (!writeInvoices || !writeLines || !writeOrders) return false;
  const found = await orderBillable(salesApi, actor, orderId).catch(() => null);
  return Boolean(found && invoiceable.has(found.order.status) && found.lines.length > 0);
}
