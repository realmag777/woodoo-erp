// invoicing.payment: a payment received for an issued invoice (SPEC "Facturación": date, amount,
// method) — managers and admins register it from the invoice's page, one operation each, undoable.
// Written only through the module's service (`serviceWrites`): the database's guard keeps it on an
// issued ordinary invoice and never beyond what is still due. The invoice reads as paid once its
// payments cover what is due (computed, app.invoicing_state); an undone payment drops it back.
import { defineModel } from "@/core/models/define";

import { paymentKinds, paymentMethods } from "../lib/status";

import { INVOICE_SUBJECT } from "./invoice";

const k = (key: string) => `invoicing.payment.${key}`;

export const PAYMENT_SUBJECT = "invoicing.payment";

/** Longest payment reference (the table's check: 100 characters). */
export const PAYMENT_REFERENCE_MAX = 100;

export const paymentModel = defineModel({
  subject: PAYMENT_SUBJECT,
  table: "app.invoicing_payments",
  label: { singular: k("singular"), plural: k("plural") },
  plural: "payments",
  fields: {
    invoice: {
      type: "relation",
      label: k("fields.invoice"),
      required: true,
      target: INVOICE_SUBJECT,
      column: "invoice_id",
    },
    // Money in (a payment) or out (a refund to the customer, round 1); payments are written only by
    // the module's service (serviceWrites).
    kind: {
      type: "choice",
      label: k("fields.kind"),
      options: paymentKinds.map((kind) => ({ value: kind, label: k(`kinds.${kind}`) })),
    },
    payment_date: { type: "date", label: k("fields.date"), required: true },
    amount: {
      type: "money",
      label: k("fields.amount"),
      required: true,
      currency: "EUR",
      min: 1,
      max: 99_999_999_999,
    },
    method: {
      type: "choice",
      label: k("fields.method"),
      required: true,
      options: paymentMethods.map((method) => ({ value: method, label: k(`methods.${method}`) })),
    },
    reference: { type: "text", label: k("fields.reference"), max: PAYMENT_REFERENCE_MAX },
    // How the audit log and history name it, kept by the database: the reference, or else the
    // invoice's number, with the amount ("F2026-0005 · 84,70 €"; a refund negative; round 2 L07).
    title: { type: "text", label: k("fields.title"), readOnly: true, max: 200 },
  },
  list: {
    columns: ["invoice", "kind", "payment_date", "method", "amount", "reference"],
    defaultSort: { field: "payment_date", direction: "desc" },
  },
  form: {
    sections: [
      {
        title: k("sections.payment"),
        rows: [
          ["invoice", "kind"],
          ["payment_date", "amount"],
          ["method", "reference"],
        ],
      },
    ],
  },
  search: ["reference"],
  filters: ["invoice", "kind", "payment_date", "method", "amount"],
  titleField: "title",
  softDelete: true,
  serviceWrites: true,
  operations: { create: false },
  // Money received: managers register it (and take it back by undo); the sales team reads it.
  permissions: { manager: "delete", sales: "read", readonly: "read" },
  constraintMessages: {
    invoicing_payments_amount: { messageKey: "invoicing.errors.paymentAmount", field: "amount" },
    invoicing_payments_draft: { messageKey: "invoicing.errors.paymentDraft" },
    invoicing_payments_closed: { messageKey: "invoicing.errors.paymentClosed" },
    invoicing_payments_over_due: { messageKey: "invoicing.errors.overDue", field: "amount" },
    invoicing_payments_over_refund: { messageKey: "invoicing.errors.overRefund", field: "amount" },
    invoicing_payments_invoice_fixed: { messageKey: "invoicing.errors.paymentInvoiceFixed" },
  },
});
