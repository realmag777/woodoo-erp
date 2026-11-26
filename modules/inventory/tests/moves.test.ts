// The rules of stock moves that need no database: kinds and signs, the opposite move an undo
// writes, how a move changes the levels, exact quantities, and the low-stock crossing.
import { describe, expect, it } from "vitest";

import { crossesBelow } from "../events";
import {
  compensateMove,
  fromThousandths,
  hasKindSign,
  isMoveKind,
  levelDelta,
  oppositeKind,
  quantityText,
  toThousandths,
} from "../moves";

const record = (values: Record<string, unknown>) => ({
  id: "7b4f0000-0000-4000-8000-000000000099",
  values,
  deleted: false,
});

describe("move kinds", () => {
  it("know their opposite, and the opposite of the opposite is the kind", () => {
    expect(oppositeKind("in")).toBe("out");
    expect(oppositeKind("reservation")).toBe("release");
    expect(oppositeKind("adjustment")).toBe("adjustment");
    for (const kind of ["in", "out", "adjustment", "reservation", "release"] as const) {
      expect(oppositeKind(oppositeKind(kind))).toBe(kind);
    }
    expect(isMoveKind("in")).toBe(true);
    expect(isMoveKind("transfer")).toBe(false);
  });

  it("check the sign of a quantity by kind (the database checks the same)", () => {
    expect(hasKindSign("in", 1)).toBe(true);
    expect(hasKindSign("in", -1)).toBe(false);
    expect(hasKindSign("out", -1)).toBe(true);
    expect(hasKindSign("release", 2)).toBe(false);
    expect(hasKindSign("adjustment", -3)).toBe(true);
    expect(hasKindSign("adjustment", 0)).toBe(false);
  });

  it("change on hand or reserved, and available by either", () => {
    expect(levelDelta("in", 5)).toEqual({ onHand: 5, reserved: 0, available: 5 });
    expect(levelDelta("out", -2)).toEqual({ onHand: -2, reserved: 0, available: -2 });
    expect(levelDelta("reservation", 3)).toEqual({ onHand: 0, reserved: 3, available: -3 });
    expect(levelDelta("release", -3)).toEqual({ onHand: 0, reserved: -3, available: 3 });
  });
});

describe("exact quantities", () => {
  it("read numbers and decimal text as thousandths, refusing a fourth decimal", () => {
    expect(toThousandths(12.5)).toBe(12_500);
    expect(toThousandths("35.500")).toBe(35_500);
    expect(toThousandths("-2.25")).toBe(-2_250);
    expect(toThousandths(0.1 + 0.2)).toBe(300);
    expect(toThousandths(1.0005)).toBeNull();
    expect(toThousandths("abc")).toBeNull();
    expect(toThousandths("-0")).toBe(0);
  });

  it("write canonical text and numbers", () => {
    expect(quantityText(12_500)).toBe("12.500");
    expect(quantityText(-2_250)).toBe("-2.250");
    expect(quantityText(0)).toBe("0.000");
    expect(fromThousandths(35_500)).toBe(35.5);
  });
});

describe("undo of a move", () => {
  it("is the opposite move, naming the move it reverses and keeping its source", () => {
    const strategy = compensateMove(
      record({
        product_id: "p",
        warehouse_id: "w",
        kind: "reservation",
        quantity: 4,
        reason: "P2026-0001",
        source_subject: "sales.order",
        source_id: "o",
      }),
      {},
      {},
      { operationId: "op", action: "insert" },
    );
    expect(strategy).toEqual({
      compensate: {
        subject: "inventory.stock_move",
        items: [
          {
            op: "create",
            values: {
              product: "p",
              warehouse: "w",
              kind: "release",
              quantity: -4,
              reason: "P2026-0001",
              reverses_move: "7b4f0000-0000-4000-8000-000000000099",
              source_subject: "sales.order",
              source_id: "o",
            },
          },
        ],
      },
    });
  });

  it("refuses anything but the undo of a creation (moves never change)", () => {
    const move = record({
      product_id: "p",
      warehouse_id: "w",
      kind: "in",
      quantity: 1,
      reason: "x",
    });
    expect(compensateMove(move, {}, {}, { operationId: "op", action: "update" })).toEqual({
      refuse: "inventory.errors.moveNotUndoable",
    });
    expect(
      compensateMove(record({ kind: "teleport" }), {}, {}, { operationId: "op", action: "insert" }),
    ).toEqual({ refuse: "inventory.errors.moveNotUndoable" });
  });
});

describe("low stock", () => {
  it("fires on the crossing below the minimum only", () => {
    expect(crossesBelow(6_000, 4_000, 5_000)).toBe(true);
    expect(crossesBelow(5_000, 4_999, 5_000)).toBe(true);
    expect(crossesBelow(4_000, 3_000, 5_000)).toBe(false);
    expect(crossesBelow(4_000, 6_000, 5_000)).toBe(false);
    expect(crossesBelow(6_000, 5_000, 5_000)).toBe(false);
    expect(crossesBelow(6_000, 0, null)).toBe(false);
  });
});
