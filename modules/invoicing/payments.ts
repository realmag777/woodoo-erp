// Payments of the invoicing module (SPEC "Facturación": register payment — date, amount, method):
// written only here (the payment model is `serviceWrites`), each one operation through the record
// service, audited and undoable — an undone payment drops the invoice back from paid, since its
// state is computed from its payments when read. Refused on a draft, on a cancelled or rectifying
// invoice, and beyond what is still due (no credit is kept): checked here for a clear message and
// again by the database's guard, under the invoice's row lock.
import "server-only";

import { withActor, type Actor, type Tx } from "@/core/db";
import type { Engine } from "@/core/engine";
import { requirePermission } from "@/core/permissions/can";
import { RecordError, type FieldIssue } from "@/core/records";

import { isUuid, readInvoice } from "./invoices";
import type { PaymentMethod } from "./lib/status";
import { INVOICE_SUBJECT, PAYMENT_SUBJECT } from "./models";

export interface PaymentRow {
  readonly id: string;
  /** YYYY-MM-DD. */
  readonly date: string;
  /** Cents. */
  readonly amount: number;
  readonly method: string;
  readonly reference: string | null;
}

/** The active payments of an invoice, oldest first, as the actor reads them. */
export async function readPayments(tx: Tx, invoiceId: string): Promise<PaymentRow[]> {
  if (!isUuid(invoiceId)) return [];
  const rows = await tx<
    { id: string; date: string; amount: string; method: string; reference: string | null }[]
  >`
    select id::text, payment_date::text as date, amount::text, method, reference
    from app.invoicing_payments
    where invoice_id = ${invoiceId}::uuid and deleted_at is null
    order by payment_date, created_at, id
  `;
  return rows.map((row) => ({ ...row, amount: Number(row.amount) }));
}

export interface PaymentInput {
  readonly invoiceId: string;
  /** YYYY-MM-DD. */
  readonly date: string;
  /** Cents, more than 0. */
  readonly amount: number;
  readonly method: PaymentMethod;
  readonly reference: string | null;
}

function invalid(issues: readonly FieldIssue[]): RecordError {
  return new RecordError("invalid", { subject: PAYMENT_SUBJECT }, { issues });
}

/** Registers a payment of an issued invoice. One operation, undoable. */
export async function registerPayment(
  engine: Engine,
  actor: Actor,
  input: PaymentInput,
): Promise<{ operationId: string | null; paymentId: string }> {
  await requirePermission(actor, PAYMENT_SUBJECT, "write");
  const invoice = await withActor(actor, (tx) => readInvoice(tx, input.invoiceId));
  if (!invoice) throw new RecordError("not_found", { subject: INVOICE_SUBJECT });
  if (invoice.status === "draft") {
    throw invalid([{ field: "invoice", messageKey: "invoicing.errors.paymentDraft" }]);
  }
  if (invoice.status !== "issued" || invoice.kind !== "normal") {
    throw invalid([{ field: "invoice", messageKey: "invoicing.errors.paymentClosed" }]);
  }
  if (!Number.isSafeInteger(input.amount) || input.amount <= 0) {
    throw invalid([{ field: "amount", messageKey: "invoicing.errors.paymentAmount" }]);
  }
  if (input.amount > invoice.amountDue) {
    throw invalid([{ field: "amount", messageKey: "invoicing.errors.overDue" }]);
  }
  const reference = input.reference?.trim() || null;
  const result = await engine.records.insertInternal(
    actor,
    PAYMENT_SUBJECT,
    {
      values: {
        invoice: invoice.id,
        payment_date: input.date,
        amount: input.amount,
        method: input.method,
        reference,
      },
    },
    { summary: { key: "invoicing.operations.payment", params: { invoice: invoice.reference } } },
  );
  return { operationId: result.operationId, paymentId: result.record.id };
}
