// sales.delivery: a delivery note (albarán) of a confirmed order (SPEC "Ventas"). Its number
// (`A2026-0001`, per year, consecutive) is assigned by the database at creation. It is made from
// the order's page with the quantities still to deliver (the module's command), then validated —
// the stock leaves the warehouse and the order becomes partially delivered or delivered — or
// cancelled while it is still a draft. A validated note is final: it is not changed and its
// validation is not undone (returns are on the ROADMAP).
import { defineModel } from "@/core/models/define";

import { deliveryStatuses } from "../lib/status";

import { ORDER_SUBJECT } from "./order";

const k = (key: string) => `sales.delivery.${key}`;

export const DELIVERY_SUBJECT = "sales.delivery";
export const DELIVERY_PATH = "/sales/deliveries";

const tones = { draft: "draft", validated: "delivered", cancelled: "cancelled" } as const;

export const deliveryModel = defineModel({
  subject: DELIVERY_SUBJECT,
  table: "app.sales_deliveries",
  label: { singular: k("singular"), plural: k("plural") },
  plural: "deliveries",
  fields: {
    number: { type: "text", label: k("fields.number"), readOnly: true, max: 20 },
    order: {
      type: "relation",
      label: k("fields.order"),
      required: true,
      target: ORDER_SUBJECT,
      column: "order_id",
      // Set when the note is made from its order, never changed (user testing P): read-only.
      serviceOnly: true,
    },
    customer_name: {
      type: "text",
      label: k("fields.customer"),
      readOnly: true,
      expression: "app.sales_delivery_customer(t.order_id)",
    },
    status: {
      type: "choice",
      label: k("fields.status"),
      // Moves only through the module's actions (their checks and stock effects).
      serviceOnly: true,
      options: deliveryStatuses.map((status) => ({
        value: status,
        label: k(`statuses.${status}`),
        tone: tones[status],
      })),
    },
    validated_at: { type: "datetime", label: k("fields.validatedAt"), readOnly: true },
    created_at: {
      type: "datetime",
      label: k("fields.createdAt"),
      readOnly: true,
      expression: "t.created_at",
    },
    notes: { type: "longtext", label: k("fields.notes"), max: 5000 },
  },
  list: {
    columns: ["number", "order", "customer_name", "status", "validated_at"],
    defaultSort: { field: "number", direction: "desc" },
  },
  form: {
    sections: [
      {
        title: k("sections.delivery"),
        rows: [
          ["order", "customer_name"],
          ["created_at", "validated_at"],
        ],
      },
      { title: k("sections.notes"), rows: [["notes"]] },
    ],
  },
  search: ["number", "customer_name"],
  // The number's parts are bookkeeping: history shows the number itself.
  historyColumns: { number_seq: "hidden", number_year: "hidden" },
  filters: ["status", "order", "created_at", "validated_at"],
  titleField: "number",
  statusField: "status",
  softDelete: false,
  // Made only from an order's page (with its lines), never as an empty generic record.
  operations: { create: false },
  permissions: { manager: "delete", sales: "write", warehouse: "write", readonly: "read" },
  recordPath: DELIVERY_PATH,
  paletteSearch: true,
  // A validated note is final (Simplifications: no undo of a validated delivery).
  lockedReason: (record) =>
    record.values.status === "validated" ? "sales.undo.deliveryValidated" : null,
  constraintMessages: {
    sales_deliveries_status_transition: { messageKey: "sales.errors.deliveryTransition" },
    sales_deliveries_order_status: { messageKey: "sales.errors.deliveryOrderStatus" },
    sales_deliveries_no_lines: { messageKey: "sales.errors.deliveryNoLines" },
    sales_deliveries_over_remaining: { messageKey: "sales.errors.overRemaining" },
    sales_deliveries_fixed: { messageKey: "sales.errors.deliveryFixed" },
  },
});
