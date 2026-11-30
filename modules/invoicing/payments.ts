// Payments of the invoicing module (SPEC "Facturación": register payment — date, amount, method):
// written only here (the payment model is `serviceWrites`), each one operation through the record
// service, audited and undoable — an undone payment drops the invoice back from paid, since its
// state is computed from its payments when read. Refused on a draft, on a cancelled or rectifying
// invoice, and beyond what is still due (no credit is kept): checked here for a clear message and
// again by the database's guard, under the invoice's row lock. A refund (round 1, J03) is money
// given back to the customer after a rectifying invoice on a paid invoice: never beyond what is to
// be given back; it settles the "refund due" state.
import "server-only";

import { randomUUID } from "node:crypto";

import type { PreviewResult } from "@/core/changes";
import { withActor, type Actor, type Tx } from "@/core/db";
import type { Engine } from "@/core/engine";
import { requirePermission } from "@/core/permissions/can";
import { RecordError, type FieldIssue } from "@/core/records";

import { isUuid, readInvoice } from "./invoices";
import type { PaymentKind, PaymentMethod } from "./lib/status";
import { INVOICE_SUBJECT, PAYMENT_SUBJECT } from "./models";

export interface PaymentRow {
  readonly id: string;
  /** YYYY-MM-DD. */
  readonly date: string;
  /** Cents. */
  readonly amount: number;
  readonly method: string;
  readonly reference: string | null;
  readonly kind: PaymentKind;
}

/** The active payments of an invoice, oldest first, as the actor reads them. */
export async function readPayments(tx: Tx, invoiceId: string): Promise<PaymentRow[]> {
  if (!isUuid(invoiceId)) return [];
  const rows = await tx<
    {
      id: string;
      date: string;
      amount: string;
      method: string;
      reference: string | null;
      kind: string;
    }[]
  >`
    select id::text, payment_date::text as date, amount::text, method, reference, kind
    from app.invoicing_payments
    where invoice_id = ${invoiceId}::uuid and deleted_at is null
    order by payment_date, created_at, id
  `;
  return rows.map((row) => ({
    ...row,
    amount: Number(row.amount),
    kind: row.kind === "refund" ? "refund" : "payment",
  }));
}

export interface PaymentInput {
  readonly invoiceId: string;
  /** YYYY-MM-DD. */
  readonly date: string;
  /** Cents, more than 0. */
  readonly amount: number;
  readonly method: PaymentMethod;
  readonly reference: string | null;
  /** A payment received (default) or a refund given back. */
  readonly kind?: PaymentKind;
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
  const { invoice, values } = await paymentOf(actor, input);
  const result = await engine.records.insertInternal(
    actor,
    PAYMENT_SUBJECT,
    { values },
    {
      summary: {
        key:
          values.kind === "refund" ? "invoicing.operations.refund" : "invoicing.operations.payment",
        params: { invoice: invoice.reference },
      },
    },
  );
  return { operationId: result.operationId, paymentId: result.record.id };
}

/**
 * The preview of a payment (the MCP tool): the same checks as `registerPayment`, as a change set
 * holding the payment, applied with the common `apply` (the database checks the amount due again).
 */
export async function previewPayment(
  engine: Engine,
  actor: Actor,
  input: PaymentInput,
): Promise<{ preview: PreviewResult; invoice: string; due: number }> {
  const { invoice, values } = await paymentOf(actor, input);
  const preview = await engine.changes.previewPlan(actor, {
    kind: "save",
    subject: PAYMENT_SUBJECT,
    summary: { key: "invoicing.operations.payment", params: { invoice: invoice.reference } },
    requests: [{ op: "create", subject: PAYMENT_SUBJECT, id: randomUUID(), values }],
  });
  return { preview, invoice: invoice.reference, due: invoice.amountDue };
}

/** The invoice a payment is for and the payment's values, after every check. */
async function paymentOf(actor: Actor, input: PaymentInput) {
  await requirePermission(actor, PAYMENT_SUBJECT, "write");
  const invoice = await withActor(actor, (tx) => readInvoice(tx, input.invoiceId));
  if (!invoice) throw new RecordError("not_found", { subject: INVOICE_SUBJECT });
  const kind = input.kind ?? "payment";
  if (invoice.status === "draft") {
    throw invalid([{ field: "invoice", messageKey: "invoicing.errors.paymentDraft" }]);
  }
  if (invoice.kind !== "normal" || (kind === "payment" && invoice.status !== "issued")) {
    throw invalid([{ field: "invoice", messageKey: "invoicing.errors.paymentClosed" }]);
  }
  if (!Number.isSafeInteger(input.amount) || input.amount <= 0) {
    throw invalid([{ field: "amount", messageKey: "invoicing.errors.paymentAmount" }]);
  }
  if (kind === "payment" && input.amount > invoice.amountDue) {
    throw invalid([{ field: "amount", messageKey: "invoicing.errors.overDue" }]);
  }
  if (kind === "refund" && input.amount > invoice.amountRefund) {
    throw invalid([{ field: "amount", messageKey: "invoicing.errors.overRefund" }]);
  }
  const reference = input.reference?.trim() || null;
  return {
    invoice,
    values: {
      invoice: invoice.id,
      kind,
      payment_date: input.date,
      amount: input.amount,
      method: input.method,
      reference,
    },
  };
}
