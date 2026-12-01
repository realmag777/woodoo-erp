// invoicing.invoice_line: one line of an invoice — copied from an order line, or typed on a manual
// invoice — with its quantity (numeric(12,3)), unit price (cents), discount (percent, before tax)
// and tax rate (one of the company's, with its rate when written). Its net and tax amounts are
// computed by the sales module's totals (shared through its public API) when the line is written.
// Written only through the module's service (`serviceWrites`): the generic form, REST, MCP and the
// bulk editor never write a line. Lines change only while the invoice is a draft (the database's
// guard, for everyone); removing a line is a soft delete. A rectifying invoice's lines are negative
// (quantity and amounts), an ordinary one's positive (the guard).
import { defineModel } from "@/core/models/define";

import { INVOICE_SUBJECT } from "./invoice";

const k = (key: string) => `invoicing.line.${key}`;

export const INVOICE_LINE_SUBJECT = "invoicing.invoice_line";

export const invoiceLineModel = defineModel({
  subject: INVOICE_LINE_SUBJECT,
  table: "app.invoicing_invoice_lines",
  label: { singular: k("singular"), plural: k("plural") },
  plural: "invoice-lines",
  fields: {
    invoice: {
      type: "relation",
      label: k("fields.invoice"),
      required: true,
      target: INVOICE_SUBJECT,
      column: "invoice_id",
    },
    // The order line it was invoiced from, if any.
    order_line: {
      type: "relation",
      label: k("fields.orderLine"),
      target: "sales.order_line",
      column: "order_line_id",
    },
    // On a rectifying invoice: the original line it corrects (round 1: partial rectifications
    // never take back more of a line than is left of it).
    source_line: {
      type: "relation",
      label: k("fields.sourceLine"),
      target: INVOICE_LINE_SUBJECT,
      column: "source_line_id",
    },
    product: {
      type: "relation",
      label: k("fields.product"),
      target: "inventory.product",
      column: "product_id",
    },
    description: { type: "text", label: k("fields.description"), required: true, max: 1000 },
    quantity: {
      type: "number",
      label: k("fields.quantity"),
      required: true,
      precision: 12,
      scale: 3,
      min: -999_999_999.999,
      max: 999_999_999.999,
    },
    unit_price: {
      type: "money",
      label: k("fields.unitPrice"),
      required: true,
      currency: "EUR",
      min: 0,
      max: 99_999_999_999,
    },
    discount: { type: "percent", label: k("fields.discount"), scale: 2, min: 0, max: 100 },
    tax_rate: {
      type: "choice",
      label: k("fields.taxRate"),
      required: true,
      options: [],
      optionsFrom: "core.tax_rates",
      column: "tax_rate_id",
    },
    tax_rate_bp: {
      type: "number",
      label: k("fields.taxRateBp"),
      required: true,
      precision: 5,
      scale: 0,
      min: 0,
      max: 10_000,
    },
    amount_net: {
      type: "money",
      label: k("fields.net"),
      required: true,
      currency: "EUR",
      min: -99_999_999_999,
      max: 99_999_999_999,
    },
    amount_tax: {
      type: "money",
      label: k("fields.tax"),
      required: true,
      currency: "EUR",
      min: -99_999_999_999,
      max: 99_999_999_999,
    },
  },
  list: {
    columns: ["invoice", "description", "quantity", "unit_price", "discount", "tax_rate"],
    defaultSort: { field: "description", direction: "asc" },
  },
  form: {
    sections: [
      {
        title: k("sections.line"),
        rows: [
          ["invoice", "product"],
          ["description"],
          ["quantity", "unit_price"],
          ["discount", "tax_rate"],
          ["amount_net", "amount_tax"],
        ],
      },
    ],
  },
  search: ["description"],
  // The rate in basis points repeats the tax rate people see (round 2 L14).
  historyColumns: { position: "hidden", tax_rate_bp: "hidden" },
  filters: ["invoice", "product", "tax_rate"],
  titleField: "description",
  softDelete: true,
  serviceWrites: true,
  operations: { create: false },
  // Removing a line is a soft delete by whoever edits the draft (the delete level on lines).
  permissions: { manager: "delete", sales: "delete", readonly: "read" },
  constraintMessages: {
    invoicing_invoice_lines_locked: { messageKey: "invoicing.errors.linesLocked" },
    invoicing_invoice_lines_invoice_fixed: {
      messageKey: "invoicing.errors.lineInvoiceFixed",
      field: "invoice",
    },
    invoicing_invoice_lines_tax_rate: {
      messageKey: "invoicing.errors.taxRate",
      field: "tax_rate",
    },
    invoicing_invoice_lines_sign: { messageKey: "invoicing.errors.sign", field: "quantity" },
    invoicing_invoice_lines_quantity: {
      messageKey: "invoicing.errors.quantity",
      field: "quantity",
    },
    invoicing_invoice_lines_discount: {
      messageKey: "invoicing.errors.discount",
      field: "discount",
    },
    invoicing_invoice_lines_price: { messageKey: "invoicing.errors.price", field: "unit_price" },
    invoicing_invoice_lines_source: { messageKey: "invoicing.errors.sourceLine" },
    invoicing_invoice_lines_over_invoiced: {
      messageKey: "invoicing.errors.overInvoiced",
      field: "quantity",
    },
  },
});
