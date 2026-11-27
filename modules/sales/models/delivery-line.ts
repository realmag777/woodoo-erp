// sales.delivery_line: one line of a delivery note — a line of the note's order, with the quantity
// it delivers and the order line's description when the note was made. Written only through the
// module's service (`serviceWrites`), with the note; changed only while the note is a draft (the
// database's guard). The undo of a note's creation soft-deletes its lines.
import { defineModel } from "@/core/models/define";

import { DELIVERY_SUBJECT } from "./delivery";
import { LINE_SUBJECT } from "./order-line";

const k = (key: string) => `sales.deliveryLine.${key}`;

export const DELIVERY_LINE_SUBJECT = "sales.delivery_line";

export const deliveryLineModel = defineModel({
  subject: DELIVERY_LINE_SUBJECT,
  table: "app.sales_delivery_lines",
  label: { singular: k("singular"), plural: k("plural") },
  plural: "delivery-lines",
  fields: {
    delivery: {
      type: "relation",
      label: k("fields.delivery"),
      required: true,
      target: DELIVERY_SUBJECT,
      column: "delivery_id",
    },
    order_line: {
      type: "relation",
      label: k("fields.orderLine"),
      required: true,
      target: LINE_SUBJECT,
      column: "order_line_id",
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
  },
  list: {
    columns: ["delivery", "description", "quantity"],
    defaultSort: { field: "description", direction: "asc" },
  },
  form: {
    sections: [
      {
        title: k("sections.line"),
        rows: [["delivery", "order_line"], ["description"], ["quantity"]],
      },
    ],
  },
  search: ["description"],
  filters: ["delivery"],
  titleField: "description",
  softDelete: true,
  serviceWrites: true,
  operations: { create: false },
  permissions: { manager: "delete", sales: "write", warehouse: "write", readonly: "read" },
  constraintMessages: {
    sales_delivery_lines_locked: { messageKey: "sales.errors.deliveryLinesLocked" },
    sales_delivery_lines_order_line: { messageKey: "sales.errors.deliveryOrderLine" },
    sales_delivery_lines_fixed: { messageKey: "sales.errors.deliveryFixed" },
    sales_delivery_lines_quantity: { messageKey: "sales.errors.quantity", field: "quantity" },
  },
});
