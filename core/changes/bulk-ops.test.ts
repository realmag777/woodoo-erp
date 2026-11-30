// Bulk operations on one record's values (bulk-ops.ts): set, ± amount or %, rounding to a price
// ending, copy between compatible fields, find and replace — and which fields take which.
import { describe, expect, it } from "vitest";

import {
  applyOperation,
  compatible,
  operationsFor,
  operationSummary,
  roundUpToEnding,
  writtenField,
  zeroPriceReason,
  type BulkField,
} from "./bulk-ops";

const money = (key: string, extra: Partial<BulkField> = {}): BulkField => ({
  key,
  type: "money",
  writable: true,
  currency: "EUR",
  ...extra,
});
const fields = new Map<string, BulkField>([
  ["price", money("price")],
  ["cost", money("cost")],
  ["stock", { key: "stock", type: "number", writable: true, scale: 3 }],
  ["vat", { key: "vat", type: "percent", writable: true, scale: 2 }],
  ["name", { key: "name", type: "text", writable: true }],
  ["notes", { key: "notes", type: "longtext", writable: true }],
  ["email", { key: "email", type: "email", writable: true }],
  ["active", { key: "active", type: "boolean", writable: true }],
  [
    "unit",
    { key: "unit", type: "choice", writable: true, options: [{ value: "ud" }, { value: "kg" }] },
  ],
  [
    "unit2",
    {
      key: "unit2",
      type: "choice",
      writable: true,
      options: [{ value: "ud" }, { value: "kg" }, { value: "l" }],
    },
  ],
  ["kind", { key: "kind", type: "choice", writable: true, options: [{ value: "a" }] }],
  [
    "tax",
    { key: "tax", type: "choice", writable: true, options: [], optionsFrom: "core.tax_rates" },
  ],
  [
    "tax2",
    { key: "tax2", type: "choice", writable: true, options: [], optionsFrom: "core.tax_rates" },
  ],
  ["category", { key: "category", type: "relation", writable: true, target: "inventory.category" }],
  ["parent", { key: "parent", type: "relation", writable: true, target: "crm.contact" }],
  ["usd", money("usd", { currency: "USD" })],
  ["sku", { key: "sku", type: "text", writable: false }],
]);
const field = (key: string) => fields.get(key) as BulkField;

describe("operations per field", () => {
  it("offer adjust to numbers, round to money, replace to text, none to read-only fields", () => {
    expect(operationsFor(field("price"))).toEqual(["set", "copy", "adjust", "round"]);
    expect(operationsFor(field("stock"))).toEqual(["set", "copy", "adjust"]);
    expect(operationsFor(field("name"))).toEqual(["set", "copy", "replace"]);
    expect(operationsFor(field("active"))).toEqual(["set", "copy"]);
    expect(operationsFor(field("sku"))).toEqual([]);
  });

  it("copy only between compatible fields", () => {
    expect(compatible(field("cost"), field("price"))).toBe(true);
    expect(compatible(field("usd"), field("price"))).toBe(false);
    expect(compatible(field("stock"), field("price"))).toBe(false);
    expect(compatible(field("name"), field("notes"))).toBe(true);
    expect(compatible(field("notes"), field("email"))).toBe(false);
    expect(compatible(field("unit"), field("unit2"))).toBe(true);
    expect(compatible(field("unit2"), field("unit"))).toBe(false);
    expect(compatible(field("unit"), field("kind"))).toBe(false);
    expect(compatible(field("tax"), field("tax2"))).toBe(true);
    expect(compatible(field("tax"), field("unit"))).toBe(false);
    expect(compatible(field("category"), field("parent"))).toBe(false);
    expect(compatible(field("price"), field("price"))).toBe(false);
    expect(compatible(field("name"), field("sku"))).toBe(false);
    expect(compatible(field("active"), field("active"))).toBe(false);
  });
});

describe("rounding prices up to an ending", () => {
  it.each([
    [1234, "99", 1299],
    [1299, "99", 1299],
    [1300, "99", 1399],
    [1100, "99", 1199],
    [1296, "95", 1395],
    [1290, "95", 1295],
    [1201, "00", 1300],
    [1200, "00", 1200],
    [0, "99", 99],
  ] as const)("%i to .%s → %i", (cents, ending, expected) => {
    expect(roundUpToEnding(cents, ending)).toBe(expected);
  });
});

describe("applying an operation", () => {
  const values = {
    price: 1000,
    cost: 450,
    stock: 2.5,
    vat: 21,
    name: "Camiseta Roja roja",
    active: true,
    tax: "iva21",
  };

  it("sets a value", () => {
    expect(applyOperation({ op: "set", field: "active", value: false }, fields, values)).toEqual({
      change: true,
      field: "active",
      value: false,
    });
  });

  it("adds an amount or a percentage, keeping cents and the field's decimals", () => {
    const adjust = (field: string, by: "amount" | "percent", amount: number) =>
      applyOperation({ op: "adjust", field, by, amount }, fields, values);
    expect(adjust("price", "percent", 10)).toMatchObject({ value: 1100 });
    expect(adjust("price", "percent", -12.5)).toMatchObject({ value: 875 });
    expect(adjust("cost", "percent", 3.33)).toMatchObject({ value: 465 });
    expect(adjust("price", "amount", -150)).toMatchObject({ value: 850 });
    expect(adjust("stock", "amount", 0.1234)).toMatchObject({ value: 2.623 });
    expect(adjust("vat", "percent", 10)).toMatchObject({ value: 23.1 });
    // Nothing to increase: unchanged (the engine then reports "no change").
    expect(adjust("price", "amount", 1)).toBeTruthy();
    expect(
      applyOperation({ op: "adjust", field: "price", by: "amount", amount: 1 }, fields, {
        price: null,
      }),
    ).toEqual({
      change: false,
    });
    expect(
      applyOperation({ op: "adjust", field: "nope", by: "amount", amount: 1 }, fields, values),
    ).toEqual({
      change: false,
    });
  });

  it("rounds a price and leaves records without one", () => {
    expect(
      applyOperation({ op: "round", field: "price", ending: "99" }, fields, values),
    ).toMatchObject({
      value: 1099,
    });
    expect(
      applyOperation({ op: "round", field: "cost", ending: "95" }, fields, { cost: null }),
    ).toEqual({
      change: false,
    });
  });

  it("leaves a price of 0 out with its reason instead of rounding it up", () => {
    for (const ending of ["99", "95", "00"] as const) {
      expect(applyOperation({ op: "round", field: "price", ending }, fields, { price: 0 })).toEqual(
        {
          change: false,
          reason: zeroPriceReason,
        },
      );
    }
    // One cent is a price: it rounds up.
    expect(
      applyOperation({ op: "round", field: "price", ending: "99" }, fields, { price: 1 }),
    ).toMatchObject({ value: 99 });
  });

  it("copies a field into another, empty included", () => {
    expect(applyOperation({ op: "copy", from: "cost", to: "price" }, fields, values)).toEqual({
      change: true,
      field: "price",
      value: 450,
    });
    expect(applyOperation({ op: "copy", from: "nope", to: "price" }, fields, values)).toMatchObject(
      {
        value: null,
      },
    );
    expect(writtenField({ op: "copy", from: "cost", to: "price" })).toBe("price");
    expect(writtenField({ op: "round", field: "price", ending: "99" })).toBe("price");
  });

  it("finds and replaces text literally, with or without case", () => {
    const replace = (find: string, replacement: string, caseSensitive: boolean) =>
      applyOperation(
        { op: "replace", field: "name", find, replace: replacement, caseSensitive },
        fields,
        values,
      );
    expect(replace("roja", "azul", true)).toMatchObject({ value: "Camiseta Roja azul" });
    expect(replace("roja", "azul", false)).toMatchObject({ value: "Camiseta azul azul" });
    // Special characters are text, not patterns; "$&" in the replacement is text too.
    expect(
      applyOperation(
        { op: "replace", field: "name", find: ".", replace: "$&", caseSensitive: true },
        fields,
        { name: "a.b" },
      ),
    ).toMatchObject({ value: "a$&b" });
    expect(replace("verde", "azul", false)).toEqual({ change: false });
    expect(
      applyOperation(
        { op: "replace", field: "name", find: "", replace: "x", caseSensitive: true },
        fields,
        values,
      ),
    ).toEqual({
      change: false,
    });
    expect(
      applyOperation(
        { op: "replace", field: "price", find: "1", replace: "2", caseSensitive: true },
        fields,
        values,
      ),
    ).toEqual({
      change: false,
    });
  });
});

describe("operation summaries (user testing L)", () => {
  const money = { key: "sale_price", type: "money", writable: true };
  it("say what each operation did, so two operations on one field read differently", () => {
    expect(
      operationSummary({ op: "adjust", field: "sale_price", by: "percent", amount: 5 }, money),
    ).toEqual({
      key: "views.bulk.summaries.percent",
      params: { sign: "+", amount: 5 },
      fields: ["sale_price"],
    });
    expect(operationSummary({ op: "round", field: "sale_price", ending: "95" }, money)).toEqual({
      key: "views.bulk.summaries.round",
      params: { ending: "95" },
      fields: ["sale_price"],
    });
    expect(
      operationSummary({ op: "adjust", field: "sale_price", by: "amount", amount: -150 }, money),
    ).toMatchObject({ key: "views.bulk.summaries.money", params: { sign: "−", amount: 1.5 } });
    expect(operationSummary({ op: "adjust", field: "qty", by: "amount", amount: 2 })).toMatchObject(
      { key: "views.bulk.summaries.amount", params: { sign: "+", amount: 2 } },
    );
    expect(operationSummary({ op: "set", field: "active", value: true }).key).toBe(
      "views.bulk.summaries.set",
    );
    expect(operationSummary({ op: "copy", from: "cost", to: "sale_price" }).fields).toEqual([
      "sale_price",
    ]);
    const long = "x".repeat(60);
    const replaced = operationSummary({
      op: "replace",
      field: "name",
      find: long,
      replace: "y",
      caseSensitive: false,
    });
    expect(String(replaced.params?.find)).toHaveLength(40);
  });
});
