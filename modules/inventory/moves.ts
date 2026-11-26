// The rules of stock moves that need no database (DIRECTRICES 3.5, 3.6), shared by the model,
// the services and the tests: the kinds and their signs, the opposite move that an undo writes,
// how a move changes the levels, and quantities as exact thousandths (numeric(12,3)) so sums
// never drift through binary fractions.
import type { ChangeSetInput } from "@/core/changes/types";
import type { AdapterRecord, UndoStrategy, UndoStrategyContext } from "@/core/records/adapter";

export const STOCK_MOVE_SUBJECT = "inventory.stock_move";

export const moveKinds = ["in", "out", "adjustment", "reservation", "release"] as const;
export type MoveKind = (typeof moveKinds)[number];

export function isMoveKind(value: unknown): value is MoveKind {
  return typeof value === "string" && (moveKinds as readonly string[]).includes(value);
}

/** The kind an undo writes to cancel a move: in ↔ out, reservation ↔ release, adjustment. */
export function oppositeKind(kind: MoveKind): MoveKind {
  switch (kind) {
    case "in":
      return "out";
    case "out":
      return "in";
    case "reservation":
      return "release";
    case "release":
      return "reservation";
    case "adjustment":
      return "adjustment";
  }
}

/** Whether `quantity` (signed) has the sign the kind needs (the database checks the same). */
export function hasKindSign(kind: MoveKind, quantity: number): boolean {
  if (quantity === 0) return false;
  if (kind === "in" || kind === "reservation") return quantity > 0;
  if (kind === "out" || kind === "release") return quantity < 0;
  return true;
}

/** How a move changes the levels: on hand (in, out, adjustment) or reserved (the others). */
export function levelDelta(
  kind: MoveKind,
  quantity: number,
): { onHand: number; reserved: number; available: number } {
  const onHandKinds: readonly MoveKind[] = ["in", "out", "adjustment"];
  if (onHandKinds.includes(kind)) return { onHand: quantity, reserved: 0, available: quantity };
  return { onHand: 0, reserved: quantity, available: -quantity };
}

// --- Exact quantities -----------------------------------------------------------------------------

/** Most a numeric(12,3) holds, in thousandths. */
export const MAX_THOUSANDTHS = 999_999_999_999;

/** A quantity (number or decimal text) in thousandths, or null when it has more than 3 decimals. */
export function toThousandths(value: number | string): number | null {
  const text = typeof value === "number" ? value.toFixed(6) : value.trim();
  const match = /^(-)?(\d{1,9})(?:\.(\d{1,6}))?$/.exec(text);
  if (!match) return null;
  const [, sign, whole = "0", fraction = ""] = match;
  if (/[1-9]/.test(fraction.slice(3))) return null;
  const thousandths = Number(whole) * 1000 + Number(fraction.slice(0, 3).padEnd(3, "0"));
  return sign && thousandths !== 0 ? -thousandths : thousandths;
}

/** Thousandths as a number with 3 decimals at most (what a numeric field stores). */
export function fromThousandths(thousandths: number): number {
  return thousandths / 1000;
}

/** Thousandths as canonical decimal text ("12.500"), e.g. for event payloads. */
export function quantityText(thousandths: number): string {
  const sign = thousandths < 0 ? "-" : "";
  const absolute = Math.abs(thousandths);
  return `${sign}${Math.trunc(absolute / 1000)}.${String(absolute % 1000).padStart(3, "0")}`;
}

// --- Undo --------------------------------------------------------------------------------------

const text = (value: unknown) => (typeof value === "string" ? value : null);

/**
 * The undo strategy of stock moves (DIRECTRICES 3.6: stock is never restored as a value): the
 * opposite move of each move the undone operation wrote — same product, warehouse, source and
 * reason, the opposite kind and quantity — naming the move it reverses. Moves never change after
 * they are written (append-only), so an undo only ever meets creations.
 */
export function compensateMove(
  record: AdapterRecord,
  _before: Readonly<Record<string, unknown>>,
  _after: Readonly<Record<string, unknown>>,
  context: UndoStrategyContext,
): UndoStrategy {
  const kind = record.values.kind;
  const quantity = Number(record.values.quantity);
  if (context.action !== "insert" || !isMoveKind(kind) || !Number.isFinite(quantity)) {
    return { refuse: "inventory.errors.moveNotUndoable" };
  }
  const sourceSubject = text(record.values.source_subject);
  const sourceId = text(record.values.source_id);
  const compensation: ChangeSetInput = {
    subject: STOCK_MOVE_SUBJECT,
    items: [
      {
        op: "create",
        values: {
          product: record.values.product_id,
          warehouse: record.values.warehouse_id,
          kind: oppositeKind(kind),
          quantity: -quantity,
          reason: record.values.reason,
          reverses_move: record.id,
          ...(sourceSubject && sourceId
            ? { source_subject: sourceSubject, source_id: sourceId }
            : {}),
        },
      },
    ],
  };
  return { compensate: compensation };
}
