// inventory.stock_move: every change of stock (DIRECTRICES 3.5) — in, out, adjustment,
// reservation, release — with its quantity signed by kind, a reason, and the document that caused
// it (`source_subject` + `source_id`, e.g. a sales order). Append-only: written once, never
// changed or deleted (no update grant, the core's append-only guard); a correction is a new move.
// Its generic create is off: moves come from the module's services (a stock adjustment, the
// public API for sales documents) and from undo, whose strategy writes the opposite move.
import { defineModel } from "@/core/models/define";

import { compensateMove, moveKinds, STOCK_MOVE_SUBJECT } from "../moves";

import { PRODUCT_SUBJECT } from "./product";
import { WAREHOUSE_SUBJECT } from "./warehouse";

const k = (key: string) => `inventory.move.${key}`;

const tones = {
  in: "delivered",
  out: "sent",
  adjustment: "draft",
  reservation: "confirmed",
  release: "cancelled",
} as const;

export const stockMoveModel = defineModel({
  subject: STOCK_MOVE_SUBJECT,
  table: "app.inventory_stock_moves",
  label: { singular: k("singular"), plural: k("plural") },
  plural: "stock-moves",
  fields: {
    product: {
      type: "relation",
      label: k("fields.product"),
      required: true,
      target: PRODUCT_SUBJECT,
      column: "product_id",
    },
    warehouse: {
      type: "relation",
      label: k("fields.warehouse"),
      required: true,
      target: WAREHOUSE_SUBJECT,
      column: "warehouse_id",
    },
    kind: {
      type: "choice",
      label: k("fields.kind"),
      required: true,
      options: moveKinds.map((kind) => ({
        value: kind,
        label: k(`kinds.${kind}`),
        tone: tones[kind],
      })),
    },
    // Signed by kind; the database checks the sign and the range of numeric(12,3).
    quantity: {
      type: "number",
      label: k("fields.quantity"),
      required: true,
      precision: 12,
      scale: 3,
    },
    reason: { type: "text", label: k("fields.reason"), required: true, max: 500 },
    source_subject: { type: "text", label: k("fields.sourceSubject"), max: 64 },
    // The document by its name and link ("Pedido P2026-0016"), never its id (core reference).
    source_id: {
      type: "text",
      label: k("fields.sourceId"),
      max: 36,
      reference: "source_subject",
    },
    // What kind of document caused the move, for the list's filter in words ("Pedido",
    // "Albarán"; none: "Ajuste"). Read-only: the source documents are those the database's
    // insert policy allows (app.inventory_document_move_allowed).
    source_type: {
      type: "choice",
      label: k("fields.sourceType"),
      readOnly: true,
      expression: "app.inventory_move_source_type(t.source_subject)",
      options: [
        { value: "order", label: k("sources.order") },
        { value: "delivery", label: k("sources.delivery") },
        { value: "none", label: k("sources.none") },
      ],
    },
    reverses_move: {
      type: "relation",
      label: k("fields.reverses"),
      target: STOCK_MOVE_SUBJECT,
      column: "reverses_move_id",
    },
    created_at: {
      type: "datetime",
      label: k("fields.createdAt"),
      readOnly: true,
      expression: "t.created_at",
    },
  },
  list: {
    columns: ["created_at", "product", "kind", "quantity", "reason", "source_id"],
    defaultSort: { field: "created_at", direction: "desc" },
  },
  form: {
    sections: [
      {
        title: k("sections.move"),
        rows: [
          ["product", "warehouse"],
          ["kind", "quantity"],
          ["reason"],
          ["created_at", "reverses_move"],
        ],
      },
      { title: k("sections.source"), rows: [["source_id"]] },
    ],
  },
  search: ["reason"],
  filters: ["product", "kind", "source_type", "created_at"],
  titleField: "reason",
  statusField: "kind",
  softDelete: false,
  operations: { create: false, update: false, delete: false },
  permissions: { manager: "write", warehouse: "write", sales: "read", readonly: "read" },
  recordPath: "/inventory/moves",
  undoStrategy: compensateMove,
  // Moves of one transaction are written in product order: each takes the product's stock lock.
  writeOrder: (values) => String(values.product ?? ""),
  constraintMessages: {
    inventory_stock_moves_sign: { messageKey: "inventory.errors.moveSign", field: "quantity" },
    inventory_stock_moves_product: { messageKey: "inventory.errors.moveProduct", field: "product" },
    inventory_stock_moves_warehouse: {
      messageKey: "inventory.errors.moveWarehouse",
      field: "warehouse",
    },
    inventory_stock_moves_reversal: { messageKey: "inventory.errors.moveReversal" },
    inventory_stock_moves_source: { messageKey: "inventory.errors.moveSource" },
  },
});
