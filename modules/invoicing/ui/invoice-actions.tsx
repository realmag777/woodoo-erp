// The invoice's actions (slot `record.invoicing.invoice.actions`, docs/design.md 11.3): a server
// component that reads the invoice as the signed-in person and renders "Download PDF" for every
// reader and, on a draft, "Issue invoice" for people with the `invoicing_issue` capability and
// write on invoices. An issued invoice shows its due date instead. The command checks every right
// again, and the database once more.
import { FileDown } from "lucide-react";

import { requireUser } from "@/core/auth/session";
import { withActor } from "@/core/db";
import { can } from "@/core/permissions/can";
import { buttonVariants } from "@/core/ui/button";
import { viewContext } from "@/core/views/format";
import type { RecordSlotProps } from "@/core/views/module-page";

import { ISSUE_CAPABILITY, readInvoice } from "../invoices";
import { INVOICE_SUBJECT } from "../models";

import { IssueButton } from "./issue-button";

export default async function InvoiceActions({ recordId, actions }: RecordSlotProps) {
  const [{ actor }, context] = await Promise.all([requireUser(), viewContext()]);
  const invoice = await withActor(actor, (tx) => readInvoice(tx, recordId));
  if (!invoice) return null;
  const draft = invoice.status === "draft";
  const [mayIssue, mayWrite] = draft
    ? await Promise.all([
        can(actor, ISSUE_CAPABILITY, "write"),
        can(actor, INVOICE_SUBJECT, "write"),
      ])
    : [false, false];
  const f = context.formatters;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {invoice.dueDate ? (
        <p className="text-sm text-muted-foreground" data-testid="invoice-due">
          {context.t("invoicing.issue.due", {
            date: f.date(`${invoice.dueDate}T12:00:00Z`),
          })}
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
      {draft && mayIssue && mayWrite && actions.command ? (
        <IssueButton
          invoiceId={invoice.id}
          version={invoice.version}
          customer={invoice.customerName}
          total={f.money(invoice.total)}
          lineCount={invoice.lineCount}
          actions={actions}
        />
      ) : null}
    </div>
  );
}
