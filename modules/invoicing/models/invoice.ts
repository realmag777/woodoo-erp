// invoicing.invoice: an invoice of a customer (SPEC "Facturación"), made from a sales order or
// by hand. A draft has no number and changes freely (customer, payment terms, notes, lines); issuing
// it — the `invoicing_issue` capability — gives it the next number of its series (`F2026-0001`),
// its issue and due dates and a snapshot of the customer's tax data, all set by the database
// (DIRECTRICES 9.2, 9.3). An issued invoice is final: `lockedReason` makes its page read-only, the
// record service and every undo refuse it, and the database refuses any change. Totals are
// read-only sums of its lines (integer cents, EUR). Drafts are deleted (soft); issued ones never.
// Stage 6b: the state people see (`state`: paid, overdue…) is computed from the payments and the
// due date when read; a rectifying invoice (`kind`) corrects an issued one, which becomes
// cancelled once rectified to zero. Round 1: partly paid and refund due states, drafts not owed,
// several (partial) rectifying invoices, tax per rate (`tax_rounding`, set by the database).
import { defaultLocale } from "@/core/i18n/config";
import { snapshotAddressText } from "@/core/i18n/regions";
import { defineModel } from "@/core/models/define";
import type { DataColumnDef } from "@/core/models/types";
import type { UndoStrategy } from "@/core/records";

import { invoiceKinds, invoiceLockedReason, invoiceStates, invoiceStatuses } from "../lib/status";

const k = (key: string) => `invoicing.invoice.${key}`;

export const INVOICE_SUBJECT = "invoicing.invoice";
export const INVOICE_PATH = "/invoicing/invoices";

/**
 * A tax-data snapshot column set by the database at issue (the customer's name, the company's
 * data): not a field, never written through the app (refused), named in the record's history.
 */
const snapshot = (label: string, address = false): DataColumnDef => ({
  label: k(`fields.${label}`),
  json: false,
  parse: () => ({ ok: false, issues: [{ field: label, messageKey: "validation.notWritable" }] }),
  // An address on one line with the country by its name ("…, Valencia, España"), as the PDF.
  describe: (value, context) =>
    typeof value !== "string"
      ? ""
      : address
        ? snapshotAddressText(value, context.locale ?? defaultLocale)
        : value,
});

const tones = {
  draft: "draft",
  issued: "issued",
  partly_paid: "partially-delivered",
  paid: "paid",
  overdue: "overdue",
  refund_due: "overdue",
  cancelled: "cancelled",
} as const;

/**
 * Undo of an invoice's operations (DIRECTRICES 3.6, 9.2): an issued invoice is locked
 * (`lockedReason`), so nothing on it is undone; a change of status — the issue itself — is never
 * undone, even if the lock were lifted. Everything else on a draft restores its values.
 */
export function invoiceUndoStrategy(
  _record: { readonly values: Readonly<Record<string, unknown>> },
  _before: Readonly<Record<string, unknown>>,
  after: Readonly<Record<string, unknown>>,
): UndoStrategy {
  return "status" in after && after.status !== "draft"
    ? { refuse: "invoicing.undo.issued" }
    : "restore";
}

export const invoiceModel = defineModel({
  subject: INVOICE_SUBJECT,
  table: "app.invoicing_invoices",
  label: { singular: k("singular"), plural: k("plural") },
  plural: "invoices",
  fields: {
    reference: {
      type: "text",
      label: k("fields.reference"),
      help: k("help.reference"),
      readOnly: true,
      max: 40,
    },
    // Once issued, the same as the reference: one column of the CSV is enough (round 2 J05).
    number: { type: "text", label: k("fields.number"), readOnly: true, max: 40, csv: false },
    customer: {
      type: "relation",
      label: k("fields.customer"),
      required: true,
      target: "crm.contact",
      column: "customer_id",
    },
    customer_name: {
      type: "text",
      label: k("fields.customerName"),
      readOnly: true,
      expression: "coalesce(t.bill_name, app.invoicing_customer_name(t.customer_id))",
    },
    // Set only when the invoice is made from an order (the module's action); the database checks
    // the order and keeps it fixed.
    order: {
      type: "relation",
      label: k("fields.order"),
      // Set only when an invoice is made from an order (the module's own action).
      serviceOnly: true,
      target: "sales.order",
      column: "order_id",
    },
    // What the issue made of it (draft, issued, cancelled); people read `state`.
    status: {
      type: "choice",
      label: k("fields.status"),
      // Moves only through the module's actions (their checks and stock effects).
      serviceOnly: true,
      // The CSV has the state people see (`state`, which includes draft and cancelled).
      csv: false,
      options: invoiceStatuses.map((status) => ({
        value: status,
        label: k(`statuses.${status}`),
        tone: tones[status],
      })),
      help: k("help.status"),
    },
    state: {
      type: "choice",
      label: k("fields.state"),
      readOnly: true,
      expression: "app.invoicing_state(t.id)",
      help: k("help.state"),
      options: invoiceStates.map((state) => ({
        value: state,
        label: k(`states.${state}`),
        tone: tones[state],
      })),
    },
    kind: {
      type: "choice",
      label: k("fields.kind"),
      readOnly: true,
      options: invoiceKinds.map((kind) => ({ value: kind, label: k(`kinds.${kind}`) })),
    },
    rectifies: {
      type: "relation",
      label: k("fields.rectifies"),
      readOnly: true,
      target: INVOICE_SUBJECT,
      column: "rectifies_id",
    },
    rectify_reason: {
      type: "longtext",
      label: k("fields.rectifyReason"),
      readOnly: true,
      max: 500,
    },
    payment_terms_days: {
      type: "number",
      label: k("fields.paymentTerms"),
      help: k("help.paymentTerms"),
      precision: 3,
      scale: 0,
      min: 0,
      max: 365,
    },
    issue_date: { type: "date", label: k("fields.issueDate"), readOnly: true },
    due_date: { type: "date", label: k("fields.dueDate"), readOnly: true },
    bill_tax_id: { type: "text", label: k("fields.billTaxId"), readOnly: true, max: 20 },
    bill_address: { type: "longtext", label: k("fields.billAddress"), readOnly: true, max: 600 },
    notes: { type: "longtext", label: k("fields.notes"), max: 5000 },
    amount_untaxed: {
      type: "money",
      label: k("fields.untaxed"),
      currency: "EUR",
      readOnly: true,
      expression: "app.invoicing_invoice_net(t.id)",
    },
    amount_tax: {
      type: "money",
      label: k("fields.tax"),
      currency: "EUR",
      readOnly: true,
      expression: "app.invoicing_invoice_tax(t.id)",
    },
    amount_total: {
      type: "money",
      label: k("fields.total"),
      currency: "EUR",
      readOnly: true,
      expression: "app.invoicing_invoice_total(t.id)",
    },
    // What is still to be collected (0 for a draft: not owed until issued).
    amount_due: {
      type: "money",
      label: k("fields.due"),
      currency: "EUR",
      readOnly: true,
      expression: "greatest(app.invoicing_amount_due(t.id), 0)",
    },
    // What is to be given back to the customer (a paid invoice rectified afterwards).
    amount_refund: {
      type: "money",
      label: k("fields.refund"),
      currency: "EUR",
      readOnly: true,
      expression: "app.invoicing_amount_refund(t.id)",
    },
  },
  list: {
    columns: ["reference", "customer", "issue_date", "due_date", "state", "amount_total"],
    defaultSort: { field: "reference", direction: "desc" },
  },
  form: {
    sections: [
      {
        title: k("sections.invoice"),
        rows: [["customer", "order"], ["payment_terms_days"], ["issue_date", "due_date"]],
      },
      {
        title: k("sections.billing"),
        description: k("sections.billingHelp"),
        rows: [["customer_name", "bill_tax_id"], ["bill_address"]],
      },
      {
        title: k("sections.totals"),
        description: k("sections.totalsHelp"),
        // What is to be given back shows in the header only when there is something (round 2).
        rows: [
          ["amount_untaxed", "amount_tax"],
          ["amount_total", "amount_due"],
        ],
      },
      { title: k("sections.notes"), rows: [["notes"]] },
    ],
  },
  search: ["reference", "customer_name"],
  filters: ["state", "kind", "customer", "issue_date", "due_date", "amount_total"],
  titleField: "reference",
  statusField: "state",
  softDelete: true,
  // Drafts are deleted by whoever made them and by people who issue (the database keeps the sales
  // team to its own drafts, round 2); issuing is a capability.
  permissions: { manager: "delete", sales: "delete", readonly: "read" },
  recordPath: INVOICE_PATH,
  paletteSearch: true,
  lockedReason: (record) => invoiceLockedReason(record.values.status),
  undoStrategy: invoiceUndoStrategy,
  // Bookkeeping of the number and the issue, as history shows it (the number itself is a field).
  historyColumns: {
    issued_at: { label: k("fields.issuedAt"), format: "datetime" },
    number_seq: "hidden",
    number_year: "hidden",
    series: "hidden",
    currency: "hidden",
    tax_rounding: "hidden",
  },
  // The issue's snapshot columns that are not fields, so the history names them.
  dataColumns: {
    bill_name: snapshot("billName"),
    company_name: snapshot("companyName"),
    company_legal_name: snapshot("companyLegalName"),
    company_tax_id: snapshot("companyTaxId"),
    company_address: snapshot("companyAddress", true),
  },
  constraintMessages: {
    invoicing_invoices_locked: { messageKey: "invoicing.locks.issued" },
    invoicing_invoices_delete_own: { messageKey: "invoicing.errors.deleteOwn" },
    invoicing_invoices_restore_invoiced: { messageKey: "invoicing.errors.restoreInvoiced" },
    invoicing_invoices_status_transition: { messageKey: "invoicing.errors.statusTransition" },
    invoicing_invoices_customer_inactive: {
      messageKey: "invoicing.errors.customerInactive",
      field: "customer",
    },
    invoicing_invoices_order_status: { messageKey: "invoicing.errors.orderStatus" },
    invoicing_invoices_customer_fixed: {
      messageKey: "invoicing.errors.customerFixed",
      field: "customer",
    },
    invoicing_invoices_rectifies_fixed: { messageKey: "invoicing.errors.rectifiesFixed" },
    invoicing_invoices_rectifies: { messageKey: "invoicing.errors.rectifies" },
    invoicing_invoices_already_rectified: { messageKey: "invoicing.errors.alreadyRectified" },
    invoicing_invoices_over_rectified: { messageKey: "invoicing.errors.overRectified" },
    invoicing_invoices_one_rectifying_draft: { messageKey: "invoicing.errors.alreadyRectified" },
    invoicing_invoices_reason: { messageKey: "invoicing.errors.reason" },
    invoicing_invoices_order_invoiced: { messageKey: "invoicing.errors.orderInvoiced" },
    invoicing_invoices_order_fixed: { messageKey: "invoicing.errors.orderFixed", field: "order" },
    invoicing_invoices_number_fixed: { messageKey: "invoicing.errors.numberFixed" },
    invoicing_invoices_no_lines: { messageKey: "invoicing.errors.noLines" },
    invoicing_invoices_series: { messageKey: "invoicing.errors.series" },
    invoicing_invoices_number_taken: { messageKey: "invoicing.errors.numberTaken" },
    invoicing_invoices_payment_terms: {
      messageKey: "invoicing.errors.paymentTerms",
      field: "payment_terms_days",
    },
  },
});
