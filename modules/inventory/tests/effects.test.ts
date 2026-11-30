// The stock effect an undo of stock moves announces (user testing round 1, Lucía 07): the planned
// opposite moves, summed per product, warehouse and level (on hand or reserved).
import { describe, expect, it } from "vitest";

import { plannedStockChanges } from "../effects";

const move = (values: Record<string, unknown>, op = "create") => ({
  subject: "inventory.stock_move",
  op,
  id: null,
  values: { product_id: "p1", warehouse_id: "w1", ...values },
});

describe("plannedStockChanges", () => {
  it("sums the opposite moves per product and level, in thousandths", () => {
    expect(
      plannedStockChanges({
        kind: "undo",
        subject: "inventory.stock_move",
        items: [
          move({ kind: "adjustment", quantity: 9 }),
          move({ kind: "out", quantity: -1.5 }),
          move({ kind: "release", quantity: -2 }),
          move({ kind: "in", quantity: 4 }, "update"),
          move({ kind: "nope", quantity: 1 }),
          { subject: "sales.order", op: "create", id: null, values: { kind: "in" } },
          move({ product_id: undefined, product: "p2", warehouse: "w1", kind: "in", quantity: 1 }),
        ],
      }),
    ).toEqual([
      { product: "p1", warehouse: "w1", level: "onHand", delta: 7_500 },
      { product: "p1", warehouse: "w1", level: "reserved", delta: -2_000 },
      { product: "p2", warehouse: "w1", level: "onHand", delta: 1_000 },
    ]);
  });
});
