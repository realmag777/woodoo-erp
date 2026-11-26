// The grid's logic without the DOM (model.ts): the 8-column limit, the keyboard map's moves, the
// pending changes (set, back to the loaded value, invalid, Ctrl+Z, summary, edits for the
// preview) and how values show in cells.
import { describe, expect, it } from "vitest";

import type { ClientField } from "../../fields/client";
import { createFormatters } from "../../i18n/format";

import {
  checkColumns,
  displayValue,
  emptyPending,
  isNumeric,
  MAX_EDITABLE_COLUMNS,
  moveCell,
  pendingEdits,
  pendingReducer,
  sameValue,
  summarize,
  type GridColumn,
  type PendingState,
} from "./model";

const field = (key: string, type: string, extra: Record<string, unknown> = {}) =>
  ({ key, type, label: key, required: false, writable: true, ...extra }) as unknown as ClientField;
const column = (index: number, editable: boolean): GridColumn => ({
  key: `f${index}`,
  field: field(`f${index}`, "text"),
  editable,
  width: 100,
});

describe("grid columns", () => {
  it("take at most 8 editable columns", () => {
    const eight = Array.from({ length: MAX_EDITABLE_COLUMNS }, (_, i) => column(i, true));
    expect(checkColumns([...eight, column(99, false)])).toHaveLength(9);
    expect(() => checkColumns([...eight, column(8, true)])).toThrow(/at most 8 editable/);
  });
});

describe("the keyboard map", () => {
  const size = { rows: 10, cols: 6, page: 4, editable: [3, 4, 5] };
  const at = { row: 2, col: 3 };
  it.each([
    ["ArrowUp", {}, { row: 1, col: 3 }],
    ["ArrowDown", {}, { row: 3, col: 3 }],
    ["ArrowLeft", {}, { row: 2, col: 2 }],
    ["ArrowRight", {}, { row: 2, col: 4 }],
    ["Home", {}, { row: 2, col: 0 }],
    ["End", {}, { row: 2, col: 5 }],
    ["Home", { ctrl: true }, { row: 0, col: 0 }],
    ["End", { ctrl: true }, { row: 9, col: 5 }],
    ["PageUp", {}, { row: 0, col: 3 }],
    ["PageDown", {}, { row: 6, col: 3 }],
    ["Tab", {}, { row: 2, col: 4 }],
    ["Tab", { shift: true }, { row: 1, col: 5 }],
  ] as const)("%s %j moves to %j", (key, modifiers, expected) => {
    expect(moveCell(at, key, modifiers, size)).toEqual(expected);
  });

  it("stays inside the grid and wraps Tab through the editable cells", () => {
    expect(moveCell({ row: 0, col: 0 }, "ArrowUp", {}, size)).toEqual({ row: 0, col: 0 });
    expect(moveCell({ row: 9, col: 5 }, "ArrowDown", {}, size)).toEqual({ row: 9, col: 5 });
    expect(moveCell({ row: 2, col: 5 }, "Tab", {}, size)).toEqual({ row: 3, col: 3 });
    expect(moveCell({ row: 9, col: 5 }, "Tab", {}, size)).toBeNull();
    expect(moveCell({ row: 0, col: 3 }, "Tab", { shift: true }, size)).toBeNull();
    expect(moveCell(at, "Tab", {}, { ...size, editable: [] })).toBeNull();
    expect(moveCell(at, "x", {}, size)).toBeNull();
    expect(moveCell(at, "ArrowDown", {}, { ...size, rows: 0 })).toBeNull();
  });
});

describe("pending changes", () => {
  const set = (
    state: PendingState,
    row: string,
    key: string,
    before: unknown,
    after: unknown,
    error?: string,
  ) =>
    pendingReducer(state, {
      type: "set",
      row,
      key,
      cell: { before, after, ...(error ? { raw: "x", error } : {}) },
    });

  it("keep before → after per record and field, and drop a cell edited back", () => {
    let state = set(emptyPending, "a", "price", 1000, 1200);
    state = set(state, "a", "cost", 400, 500);
    state = set(state, "b", "price", 900, 990);
    expect(summarize(state)).toEqual({ changes: 3, records: 2, invalid: 0 });
    state = set(state, "a", "cost", 400, 400);
    expect(state.cells.a).toEqual({ price: { before: 1000, after: 1200 } });
    expect(set(emptyPending, "a", "x", null, "")).toBe(emptyPending);
  });

  it("count invalid values, and revert the last change with Ctrl+Z", () => {
    let state = set(emptyPending, "a", "price", 1000, 1000, "No es un número");
    expect(summarize(state)).toEqual({ changes: 1, records: 1, invalid: 1 });
    state = set(state, "a", "price", 1000, 1100);
    expect(summarize(state).invalid).toBe(0);
    state = pendingReducer(state, { type: "undo" });
    expect(state.cells.a?.price?.error).toBe("No es un número");
    state = pendingReducer(state, { type: "undo" });
    expect(state.cells).toEqual({});
    expect(pendingReducer(state, { type: "undo" })).toBe(state);
    expect(pendingReducer(set(state, "a", "p", 1, 2), { type: "clear" })).toBe(emptyPending);
  });

  it("become the preview's edits, with the versions the grid loaded", () => {
    let state = set(emptyPending, "a", "price", 1000, 1200);
    state = set(state, "a", "active", true, false);
    state = set(state, "gone", "price", 1, 2);
    expect(pendingEdits(state, (id) => (id === "a" ? "17" : undefined))).toEqual([
      { id: "a", version: "17", values: { price: 1200, active: false } },
    ]);
  });

  it("compare empty values and lists by what they hold", () => {
    expect(sameValue(null, "")).toBe(true);
    expect(sameValue(["a"], ["a"])).toBe(true);
    expect(sameValue(1, 2)).toBe(false);
  });
});

describe("cell display", () => {
  const context = {
    formatters: createFormatters("es", "Europe/Madrid"),
    yes: "Sí",
    no: "No",
    titles: { c1: "Herramientas" },
  };
  it.each([
    [field("p", "money"), 1299, "12,99 €"],
    [field("n", "number", { scale: 3 }), 2.5, "2,5"],
    [field("v", "percent"), 21, "21 %"],
    [field("d", "date"), "2026-11-26", "26 nov 2026"],
    [field("b", "boolean"), true, "Sí"],
    [field("b", "boolean"), false, "No"],
    [field("c", "choice", { options: [{ value: "ud", label: "Unidad" }] }), "ud", "Unidad"],
    [field("m", "multichoice", { options: [{ value: "a", label: "A" }] }), ["a", "z"], "A, z"],
    [field("r", "relation"), "c1", "Herramientas"],
    [
      field("r", "relation", { relationOptions: [{ value: "c2", label: "Pintura" }] }),
      "c2",
      "Pintura",
    ],
    [field("t", "tags"), ["x", "y"], "x, y"],
    [field("s", "text"), "Hola", "Hola"],
    [field("s", "text"), null, ""],
  ])("%#: shows %j", (f, value, expected) => {
    // Intl uses no-break spaces before € and %.
    expect(displayValue(f, value, context).replace(/\s/g, " ")).toBe(expected);
  });

  it("aligns numbers right", () => {
    expect(isNumeric(field("p", "money"))).toBe(true);
    expect(isNumeric(field("s", "text"))).toBe(false);
  });
});
