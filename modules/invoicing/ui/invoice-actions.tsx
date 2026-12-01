// The invoice's actions (slot `record.invoicing.invoice.actions`, docs/design.md 11.3): a server
// component that reads the invoice as the signed-in person and renders, besides the state badge of
// the header:
// - its links: the invoice a rectifying invoice corrects, or the rectifying invoices of this one;
// - what is to be given back to the customer, when a rectifying invoice gave back more than is
//   left to pay (round 1, J03), with "Register refund" for people with write on payments;
// - the due date of an issued invoice and "Download PDF" for every reader;
// - the reason of a rectifying invoice (round 2, J02);
// - on a draft, "Issue invoice" for people with the `invoicing_issue` capability and write, and
//   "Delete draft" for its creator and for people who issue (round 2, L01/C02);
// - on an issued invoice with something due, "Register payment" for people with write on payments;
// - on an issued ordinary invoice without a draft rectifying invoice, "Rectify" for people with
//   the `invoicing_issue` capability (round 1: managers and admins) who write invoices.
// The commands check every right again, and the database once more.
import { FileDown } from "lucide-react";
import Link from "next/link";

import { requireUser } from "@/core/auth/session";
import { withActor } from "@/core/db";
import { can } from "@/core/permissions/can";
import { buttonVariants } from "@/core/ui/button";
import { viewContext } from "@/core/views/format";
import type { RecordSlotProps } from "@/core/views/module-page";

import { ISSUE_CAPABILITY, readInvoice } from "../invoices";
import { rectifiable, takesPayments, takesRefund } from "../lib/status";
import { INVOICE_LINE_SUBJECT, INVOICE_PATH, INVOICE_SUBJECT, PAYMENT_SUBJECT } from "../models";

import { CreateRectifying } from "./create-rectifying";
import { DeleteDraft } from "./delete-draft";
import { IssueButton } from "./issue-button";
import { RegisterPayment } from "./register-payment";

const linkClass =
  "rounded-sm text-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

export default async function InvoiceActions({ recordId, actions }: RecordSlotProps) {
  const [{ actor }, context] = await Promise.all([requireUser(), viewContext()]);
  const invoice = await withActor(actor, (tx) => readInvoice(tx, recordId));
  if (!invoice) return null;
  const [mayIssue, writeInvoices, writeLines, writePayments, deleteInvoices] = await Promise.all([
    can(actor, ISSUE_CAPABILITY, "write"),
    can(actor, INVOICE_SUBJECT, "write"),
    can(actor, INVOICE_LINE_SUBJECT, "write"),
    can(actor, PAYMENT_SUBJECT, "write"),
    can(actor, INVOICE_SUBJECT, "delete"),
  ]);
  // A draft is deleted by whoever made it, or by people who issue (the database checks it too).
  const mayDelete =
    actions.remove !== undefined &&
    invoice.status === "draft" &&
    deleteInvoices &&
    (mayIssue || invoice.createdBy === actor.userId);
  const command = actions.command !== undefined;
  const f = context.formatters;
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Madrid" }).format(new Date());
  return (
    <div className="flex flex-wrap items-center gap-2">
      {invoice.rectifiesId && invoice.rectifiesReference ? (
        <Link
          href={`${INVOICE_PATH}/${invoice.rectifiesId}`}
          className={linkClass}
          data-testid="invoice-rectifies"
        >
          {context.t("invoicing.rectify.rectifies", { invoice: invoice.rectifiesReference })}
        </Link>
      ) : null}
      {invoice.rectifyReason ? (
        <p className="w-full text-sm wrap-break-word" data-testid="invoice-rectify-reason">
          {context.t("invoicing.rectify.reasonShown", { reason: invoice.rectifyReason })}
        </p>
      ) : null}
      {invoice.rectifiedBy.map((rectifying) => (
        <Link
          key={rectifying.id}
          href={`${INVOICE_PATH}/${rectifying.id}`}
          className={linkClass}
          data-testid="invoice-rectified-by"
        >
          {context.t("invoicing.rectify.rectifiedBy", { invoice: rectifying.reference })}
        </Link>
      ))}
      {invoice.amountRefund > 0 ? (
        <p className="text-sm font-medium text-danger" data-testid="invoice-refund">
          {context.t("invoicing.payments.refundDue", { amount: f.money(invoice.amountRefund) })}
        </p>
      ) : null}
      {invoice.dueDate && invoice.kind === "normal" && invoice.status === "issued" ? (
        <p
          className={
            invoice.state === "overdue" ? "text-sm text-danger" : "text-sm text-muted-foreground"
          }
          data-testid="invoice-due"
        >
          {context.t("invoicing.issue.due", { date: f.date(`${invoice.dueDate}T12:00:00Z`) })}
        </p>
      ) : null}
      <a
        href={`/api/documents/invoicing/invoice/${invoice.id}`}
        download
        className={buttonVariants({ variant: "outline" })}
      >
        <FileDown aria-hidden="true" />
        {context.t("invoicing.pdf.download")}
      </a>
      {command && invoice.status === "draft" && mayIssue && writeInvoices ? (
        <IssueButton
          invoiceId={invoice.id}
          version={invoice.version}
          customer={invoice.customerName}
          total={f.money(invoice.total)}
          lineCount={invoice.lineCount}
          actions={actions}
        />
      ) : null}
      {command && writePayments && takesPayments(invoice) ? (
        <RegisterPayment
          invoiceId={invoice.id}
          due={f.money(invoice.amountDue)}
          dueInput={f.number(invoice.amountDue / 100, {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
            useGrouping: false,
          })}
          today={today}
          actions={actions}
        />
      ) : null}
      {command && writePayments && takesRefund(invoice) ? (
        <RegisterPayment
          kind="refund"
          invoiceId={invoice.id}
          due={f.money(invoice.amountRefund)}
          dueInput={f.number(invoice.amountRefund / 100, {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
            useGrouping: false,
          })}
          today={today}
          actions={actions}
        />
      ) : null}
      {mayDelete ? (
        <DeleteDraft
          invoiceId={invoice.id}
          subject={INVOICE_SUBJECT}
          reference={invoice.reference}
          fromOrder={invoice.orderId !== null}
          listPath={INVOICE_PATH}
          actions={actions}
        />
      ) : null}
      {command && mayIssue && writeInvoices && writeLines && rectifiable(invoice) ? (
        <CreateRectifying invoiceId={invoice.id} reference={invoice.reference} actions={actions} />
      ) : null}
    </div>
  );
}
