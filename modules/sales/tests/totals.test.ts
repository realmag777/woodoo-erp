// Totals and taxes of sales documents (DIRECTRICES 8.1, 9.1): integer cents, rounding half up per
// line, the discount before tax, totals per tax rate — table-driven, with the rounding edges and
// the company's rates (0 %, 4 %, 10 %, 21 %). Also the status machine and the order's undo rules.
import { describe, expect, it } from "vitest";

import { impactEffects } from "../effects";
import { canTransition, isOrderStatus, linesEditable, orderStatuses } from "../lib/status";
import {
  documentTotals,
  FiguresError,
  lineAmounts,
  MAX_AMOUNT,
  MAX_QUANTITY,
  rateTax,
  roundHalfUp,
  toUnits,
  type LineFigures,
} from "../lib/totals";
import { orderUndoStrategy } from "../models";

const line = (quantity: number, unitPrice: number, rateBp: number, discount = 0): LineFigures => ({
  quantity,
  unitPrice,
  discount,
  rateBp,
});

describe("line amounts", () => {
  it.each([
    // [what, figures, net, tax]
    ["1 × 10,00 at 21 %", line(1_000, 1_000, 2_100), 1_000, 210],
    ["1 × 19,90 at 4 %", line(1_000, 1_990, 400), 1_990, 80],
    ["3 × 9,90 at 10 %", line(3_000, 990, 1_000), 2_970, 297],
    ["2 × 45,00 at 0 %", line(2_000, 4_500, 0), 9_000, 0],
    ["2,5 × 3,99 at 10 % (net 9,975 → 9,98)", line(2_500, 399, 1_000), 998, 100],
    [
      "1 × 100,00 less 12,5 % at 21 % (tax 18,375 → 18,38)",
      line(1_000, 10_000, 2_100, 1_250),
      8_750,
      1_838,
    ],
    ["6 × 6,75 less 10 % at 21 %", line(6_000, 675, 2_100, 1_000), 3_645, 765],
    ["half a cent rounds up (1 × 0,01 less 50 %)", line(1_000, 1, 2_100, 5_000), 1, 0],
    ["just under half a cent rounds down (0,499 × 0,01)", line(499, 1, 0), 0, 0],
    ["0,333 × 0,03 (0,999 cents → 1)", line(333, 3, 2_100), 1, 0],
    ["3 × 0,05 at 21 % (tax 3,15 → 3)", line(3_000, 5, 2_100), 15, 3],
    ["5 × 0,10 at 21 % (tax 10,5 → 11)", line(5_000, 10, 2_100), 50, 11],
    ["a 100 % discount", line(4_000, 2_500, 2_100, 10_000), 0, 0],
    ["a free line", line(1_000, 0, 2_100), 0, 0],
    ["the smallest quantity", line(1, 100_000, 2_100), 100, 21],
  ])("%s", (_, figures, net, tax) => {
    expect(lineAmounts(figures)).toEqual({ net, tax, total: net + tax });
  });

  it.each([
    ["quantity", line(0, 100, 2_100)],
    ["quantity", line(-1_000, 100, 2_100)],
    ["quantity", line(1.5, 100, 2_100)],
    ["quantity", line(MAX_QUANTITY + 1, 1, 0)],
    ["price", line(1_000, -1, 2_100)],
    ["price", line(1_000, 10.5, 2_100)],
    ["discount", line(1_000, 100, 2_100, 10_001)],
    ["discount", line(1_000, 100, 2_100, -1)],
    ["rate", line(1_000, 100, 10_001)],
    ["amountTooLarge", line(MAX_QUANTITY, MAX_AMOUNT, 2_100)],
  ])("refuses figures out of range: %s", (problem, figures) => {
    expect(() => lineAmounts(figures)).toThrow(FiguresError);
    try {
      lineAmounts(figures);
    } catch (error) {
      expect((error as FiguresError).problem).toBe(problem);
    }
  });

  it("rounds half up on exact integers", () => {
    expect(roundHalfUp(5n, 10n)).toBe(1n);
    expect(roundHalfUp(4n, 10n)).toBe(0n);
    expect(roundHalfUp(15n, 10n)).toBe(2n);
    expect(roundHalfUp(0n, 10n)).toBe(0n);
  });
});

describe("document totals", () => {
  it("sums nets and taxes per tax rate, highest rate first", () => {
    const lines = [
      { rateId: "iva10", rateBp: 1_000, ...lineAmounts(line(4_000, 990, 1_000)) },
      { rateId: "iva21", rateBp: 2_100, ...lineAmounts(line(2_000, 3_000, 2_100)) },
      { rateId: "iva21", rateBp: 2_100, ...lineAmounts(line(1_000, 2_500, 2_100)) },
      { rateId: "iva0", rateBp: 0, ...lineAmounts(line(1_000, 4_500, 0)) },
      { rateId: "iva4", rateBp: 400, ...lineAmounts(line(1_000, 1_990, 400)) },
    ];
    expect(documentTotals(lines)).toEqual({
      byRate: [
        { rateId: "iva21", rateBp: 2_100, base: 8_500, tax: 1_260 + 525 },
        { rateId: "iva10", rateBp: 1_000, base: 3_960, tax: 396 },
        { rateId: "iva4", rateBp: 400, base: 1_990, tax: 80 },
        { rateId: "iva0", rateBp: 0, base: 4_500, tax: 0 },
      ],
      untaxed: 8_500 + 3_960 + 1_990 + 4_500,
      tax: 1_785 + 396 + 80,
      total: 18_950 + 2_261,
    });
  });

  it("rounds the tax once per rate, where the sum of rounded line taxes is a cent off", () => {
    // Round 1 (Lucía): 10 × 6,75 € + 2 × 79,90 €, IVA 21 %. Lines: 14,18 + 33,56 = 47,74 €;
    // the base 227,30 € × 21 % = 47,733 → 47,73 €.
    const lines = [
      { rateId: "iva21", rateBp: 2_100, ...lineAmounts(line(10_000, 675, 2_100)) },
      { rateId: "iva21", rateBp: 2_100, ...lineAmounts(line(2_000, 7_990, 2_100)) },
    ];
    expect(lines.map((each) => each.tax)).toEqual([1_418, 3_356]);
    expect(documentTotals(lines)).toEqual({
      byRate: [{ rateId: "iva21", rateBp: 2_100, base: 22_730, tax: 4_773 }],
      untaxed: 22_730,
      tax: 4_773,
      total: 27_503,
    });
    // Invoices issued before the rule keep the sum of their lines' taxes.
    expect(documentTotals(lines, { perLine: true }).tax).toBe(4_774);
  });

  it("gives a negative base exactly the opposite tax (a rectifying invoice)", () => {
    expect(rateTax(22_730, 2_100)).toBe(4_773);
    expect(rateTax(-22_730, 2_100)).toBe(-4_773);
    // Half a cent: away from zero both ways (as Postgres round(numeric)).
    expect(rateTax(50, 1_000)).toBe(5);
    expect(rateTax(5, 1_000)).toBe(1);
    expect(rateTax(-5, 1_000)).toBe(-1);
    expect(Object.is(rateTax(-1, 2_100), 0)).toBe(true);
    const lines = [{ rateId: "iva10", rateBp: 1_000, net: -15, tax: -2 }];
    expect(documentTotals(lines).tax).toBe(-2);
  });

  it("rounds a rectifying invoice's VAT on top of the bases rectified before it", () => {
    // The original: 12,50 € + 7,50 € at 21 % = VAT 4,20 €. First rectification −12,50 € → −2,63 €;
    // the second −7,50 € on top of it: round(−20,00 × 21 %) − round(−12,50 × 21 %) = −1,57 €.
    const second = [{ rateId: "iva21", rateBp: 2_100, net: -750, tax: -158 }];
    expect(documentTotals(second).tax).toBe(-158);
    expect(
      documentTotals(second, { earlierBases: new Map([["iva21:2100", -1_250]]) }),
    ).toMatchObject({ tax: -157, total: -907 });
    // Another rate's earlier base does not count.
    expect(documentTotals(second, { earlierBases: new Map([["iva10:1000", -1_250]]) }).tax).toBe(
      -158,
    );
  });

  it("keeps a rate written with another percentage apart, and is empty without lines", () => {
    const totals = documentTotals([
      { rateId: "iva21", rateBp: 2_100, net: 100, tax: 21 },
      { rateId: "iva21", rateBp: 1_800, net: 100, tax: 18 },
    ]);
    expect(totals.byRate.map((rate) => rate.rateBp)).toEqual([2_100, 1_800]);
    expect(documentTotals([])).toEqual({ byRate: [], untaxed: 0, tax: 0, total: 0 });
    // Same rate, ids in order.
    expect(
      documentTotals([
        { rateId: "b", rateBp: 0, net: 1, tax: 0 },
        { rateId: "a", rateBp: 0, net: 1, tax: 0 },
      ]).byRate.map((rate) => rate.rateId),
    ).toEqual(["a", "b"]);
  });
});

describe("decimals in integer units", () => {
  it.each([
    [2.5, 3, 2_500],
    [0.001, 3, 1],
    [10.5, 2, 1_050],
    [0.1 + 0.2, 1, 3],
    [12.34, 2, 1_234],
    [-0, 2, 0],
    [0.0001, 3, null],
    [12.345, 2, null],
    [Number.NaN, 2, null],
    [Number.POSITIVE_INFINITY, 2, null],
  ])("%s at scale %s is %s", (value, scale, expected) => {
    expect(toUnits(value, scale)).toBe(expected);
  });
});

describe("status machine", () => {
  const allowed = new Set([
    "draft>sent",
    "draft>confirmed",
    "draft>cancelled",
    "sent>confirmed",
    "sent>cancelled",
    "confirmed>cancelled",
    "confirmed>partially_delivered",
    "confirmed>delivered",
    "partially_delivered>delivered",
    "partially_delivered>cancelled",
  ]);
  it.each(orderStatuses.flatMap((from) => orderStatuses.map((to) => [from, to] as const)))(
    "%s → %s",
    (from, to) => {
      expect(canTransition(from, to)).toBe(allowed.has(`${from}>${to}`));
    },
  );

  it("lets lines change only on a draft or a sent quotation", () => {
    expect(orderStatuses.filter(linesEditable)).toEqual(["draft", "sent"]);
    expect(isOrderStatus("sent")).toBe(true);
    expect(isOrderStatus("shipped")).toBe(false);
    expect(isOrderStatus(3)).toBe(false);
  });
});

describe("undo of an order's operations", () => {
  const order = (status: string) => ({ id: "o1", values: { status } });
  const update = { action: "update" as const };

  it("cancels a creation only while the order is a quotation", () => {
    expect(orderUndoStrategy(order("draft"), {}, {}, { action: "insert" })).toBe("restore");
    expect(orderUndoStrategy(order("sent"), {}, {}, { action: "insert" })).toBe("restore");
    expect(orderUndoStrategy(order("confirmed"), {}, {}, { action: "insert" })).toEqual({
      refuse: "sales.undo.notQuotation",
    });
  });

  it("undoes a confirmation by cancelling the order", () => {
    expect(
      orderUndoStrategy(order("confirmed"), { status: "sent" }, { status: "confirmed" }, update),
    ).toEqual({
      compensate: {
        subject: "sales.order",
        items: [{ op: "update", id: "o1", patch: { status: "cancelled" } }],
      },
    });
  });

  it("refuses a status change undone after the status moved on, restores the rest", () => {
    expect(
      orderUndoStrategy(order("cancelled"), { status: "sent" }, { status: "confirmed" }, update),
    ).toEqual({ refuse: "sales.undo.statusChanged" });
    expect(orderUndoStrategy(order("sent"), { status: "draft" }, { status: "sent" }, update)).toBe(
      "restore",
    );
    expect(orderUndoStrategy(order("confirmed"), { notes: "a" }, { notes: "b" }, update)).toBe(
      "restore",
    );
  });
});

describe("stock impact in the preview", () => {
  it("flags a product that would go below zero", () => {
    expect(
      impactEffects([
        {
          productId: "p1",
          name: "Martillo",
          unit: "ud",
          available: "3.000",
          after: "-2.000",
          negative: true,
        },
        {
          productId: "p2",
          name: "Clavos",
          unit: "kg",
          available: "10.500",
          after: "8.000",
          negative: false,
        },
      ]),
    ).toEqual([
      {
        messageKey: "sales.confirm.stockNegative",
        params: { product: "Martillo", before: 3, after: -2, unit: "ud" },
        subject: "inventory.product",
        recordId: "p1",
      },
      {
        messageKey: "sales.confirm.stock",
        params: { product: "Clavos", before: 10.5, after: 8, unit: "kg" },
        subject: "inventory.product",
        recordId: "p2",
      },
    ]);
  });
});
