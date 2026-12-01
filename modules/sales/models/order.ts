// sales.order: a quotation and the order it becomes — one document in different statuses (SPEC
// "Ventas"). Its number (`P2026-0001`, per year, consecutive) is assigned by the database at
// creation and never changes; the customer is a CRM contact; the salesperson a person who reads
// orders. Totals are read-only sums of its lines (integer cents, EUR). The status moves only
// through the module's actions (Mark as sent, Confirm, Cancel): it is not part of the form, and
// the database keeps the transitions. Orders are cancelled, never deleted. Once confirmed (or
// cancelled) the header is read-only like the lines (round 1, C02).
import { defineModel } from "@/core/models/define";
import type { UndoStrategy } from "@/core/records";

import { linesEditable, orderStatuses, isOrderStatus } from "../lib/status";

const k = (key: string) => `sales.order.${key}`;

export const ORDER_SUBJECT = "sales.order";
export const ORDER_PATH = "/sales/orders";

const tones = {
  draft: "draft",
  sent: "sent",
  confirmed: "confirmed",
  partially_delivered: "partially-delivered",
  delivered: "delivered",
  cancelled: "cancelled",
} as const;

/**
 * Undo of an order's operations (DIRECTRICES 3.6), besides restoring the before-values:
 * - a creation is cancelled (status) — only while the order is still a quotation: once confirmed
 *   it holds stock, and the way back is Cancel;
 * - a status change is undone only while the order is still in the status it set;
 * - a confirmation is undone by cancelling the order: its reservation is released by the opposite
 *   stock moves of the same undo (the stock moves' own strategy).
 */
export function orderUndoStrategy(
  record: { readonly id: string; readonly values: Readonly<Record<string, unknown>> },
  _before: Readonly<Record<string, unknown>>,
  after: Readonly<Record<string, unknown>>,
  context: { readonly action: "insert" | "update" },
): UndoStrategy {
  const current = record.values.status;
  if (context.action === "insert") {
    return isOrderStatus(current) && linesEditable(current)
      ? "restore"
      : { refuse: "sales.undo.notQuotation" };
  }
  if (!("status" in after)) return "restore";
  if (current !== after.status) return { refuse: "sales.undo.statusChanged" };
  if (after.status === "confirmed") {
    return {
      compensate: {
        subject: ORDER_SUBJECT,
        items: [{ op: "update", id: record.id, patch: { status: "cancelled" } }],
      },
    };
  }
  return "restore";
}

export const orderModel = defineModel({
  subject: ORDER_SUBJECT,
  table: "app.sales_orders",
  // A new order starts as a quotation (round 2, C11): "Nuevo presupuesto".
  label: { singular: k("singular"), plural: k("plural"), create: "sales.palette.newQuotation" },
  plural: "orders",
  fields: {
    number: { type: "text", label: k("fields.number"), readOnly: true, max: 20 },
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
      expression: "app.sales_customer_name(t.customer_id)",
    },
    status: {
      type: "choice",
      label: k("fields.status"),
      // Moves only through the module's actions (their checks and stock effects).
      serviceOnly: true,
      options: orderStatuses.map((status) => ({
        value: status,
        label: k(`statuses.${status}`),
        tone: tones[status],
      })),
    },
    quotation_date: {
      type: "date",
      label: k("fields.quotationDate"),
      help: k("help.quotationDate"),
    },
    valid_until: { type: "date", label: k("fields.validUntil") },
    confirmed_at: { type: "datetime", label: k("fields.confirmedAt"), readOnly: true },
    salesperson: {
      type: "relation",
      label: k("fields.salesperson"),
      help: k("help.salesperson"),
      target: "core.user",
      column: "salesperson_id",
    },
    notes: { type: "longtext", label: k("fields.notes"), max: 5000 },
    amount_untaxed: {
      type: "money",
      label: k("fields.untaxed"),
      currency: "EUR",
      readOnly: true,
      expression: "app.sales_order_net(t.id)",
    },
    amount_tax: {
      type: "money",
      label: k("fields.tax"),
      currency: "EUR",
      readOnly: true,
      expression: "app.sales_order_tax(t.id)",
    },
    amount_total: {
      type: "money",
      label: k("fields.total"),
      currency: "EUR",
      readOnly: true,
      expression: "app.sales_order_total(t.id)",
    },
  },
  list: {
    columns: ["number", "customer", "quotation_date", "salesperson", "status", "amount_total"],
    defaultSort: { field: "number", direction: "desc" },
  },
  form: {
    sections: [
      {
        title: k("sections.order"),
        rows: [["customer"], ["quotation_date", "valid_until"], ["salesperson", "confirmed_at"]],
      },
      {
        title: k("sections.totals"),
        description: k("sections.totalsHelp"),
        rows: [["amount_untaxed", "amount_tax"], ["amount_total"]],
      },
      { title: k("sections.notes"), rows: [["notes"]] },
    ],
  },
  search: ["number", "customer_name"],
  // The number's parts are bookkeeping: history shows the number itself.
  historyColumns: { number_seq: "hidden", number_year: "hidden", currency: "hidden" },
  filters: ["status", "customer", "quotation_date", "salesperson", "amount_total"],
  titleField: "number",
  statusField: "status",
  softDelete: false,
  permissions: { manager: "delete", sales: "write", warehouse: "read", readonly: "read" },
  recordPath: ORDER_PATH,
  paletteSearch: true,
  undoStrategy: orderUndoStrategy,
  // Confirmed, delivered or cancelled: the header is final like the lines (the database keeps it);
  // only the status actions still move the order.
  formLockedReason: (record) =>
    record.values.status === "cancelled"
      ? "sales.locks.cancelled"
      : isOrderStatus(record.values.status) && !linesEditable(record.values.status)
        ? "sales.locks.header"
        : null,
  constraintMessages: {
    sales_orders_header_locked: { messageKey: "sales.locks.header" },
    sales_orders_customer_inactive: {
      messageKey: "sales.errors.customerInactive",
      field: "customer",
    },
    sales_orders_salesperson_invalid: {
      messageKey: "sales.errors.salespersonInvalid",
      field: "salesperson",
    },
    sales_orders_valid_until: { messageKey: "sales.errors.validUntil", field: "valid_until" },
    sales_orders_status_transition: { messageKey: "sales.errors.statusTransition" },
    sales_orders_no_lines: { messageKey: "sales.errors.noLines" },
    sales_orders_number_fixed: { messageKey: "sales.errors.numberFixed" },
  },
});
