// sales.order_line: one line of an order — a product of the catalogue (through the inventory
// module's API) or free text — with its quantity (numeric(12,3)), unit price (cents), discount
// (percent, before tax) and tax rate (one of the company's, with its rate when written). Its net
// and tax amounts are computed by the module's totals (lib/totals.ts) when the line is written.
// Written only through the module's service (`serviceWrites`): the generic form, REST, MCP and the
// bulk editor never write a line, so the amounts always match the figures. Lines change only while
// the order is a draft or sent (the database's guard); removing a line is a soft delete.
import { defineModel } from "@/core/models/define";

import { ORDER_SUBJECT } from "./order";

const k = (key: string) => `sales.line.${key}`;

export const LINE_SUBJECT = "sales.order_line";

export const lineModel = defineModel({
  subject: LINE_SUBJECT,
  table: "app.sales_order_lines",
  label: { singular: k("singular"), plural: k("plural") },
  plural: "order-lines",
  fields: {
    order: {
      type: "relation",
      label: k("fields.order"),
      required: true,
      target: ORDER_SUBJECT,
      column: "order_id",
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
      min: 0.001,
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
      min: 0,
      max: 99_999_999_999,
    },
    amount_tax: {
      type: "money",
      label: k("fields.tax"),
      required: true,
      currency: "EUR",
      min: 0,
      max: 99_999_999_999,
    },
  },
  list: {
    columns: [
      "order",
      "description",
      "quantity",
      "unit_price",
      "discount",
      "tax_rate",
      "amount_net",
    ],
    defaultSort: { field: "description", direction: "asc" },
  },
  form: {
    sections: [
      {
        title: k("sections.line"),
        rows: [
          ["order", "product"],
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
  filters: ["order", "product", "tax_rate"],
  titleField: "description",
  softDelete: true,
  serviceWrites: true,
  operations: { create: false },
  // Removing a line is a soft delete by whoever edits the order (the delete level on lines).
  permissions: { manager: "delete", sales: "delete", warehouse: "read", readonly: "read" },
  constraintMessages: {
    sales_order_lines_locked: { messageKey: "sales.errors.linesLocked" },
    sales_order_lines_tax_rate: { messageKey: "sales.errors.taxRate", field: "tax_rate" },
    sales_order_lines_product: { messageKey: "sales.errors.productInactive", field: "product" },
    sales_order_lines_order_fixed: { messageKey: "sales.errors.lineOrderFixed", field: "order" },
    sales_order_lines_quantity: { messageKey: "sales.errors.quantity", field: "quantity" },
    sales_order_lines_discount: { messageKey: "sales.errors.discount", field: "discount" },
    sales_order_lines_price: { messageKey: "sales.errors.price", field: "unit_price" },
  },
});
