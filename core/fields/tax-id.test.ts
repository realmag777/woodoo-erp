import { describe, expect, it } from "vitest";

import { checkValue } from "./validate";
import { isSpanishTaxId, normalizeTaxId, taxIdKind } from "./tax-id";

describe("Spanish tax ids (NIF / NIE / CIF)", () => {
  it.each([
    ["12345678Z", "nif"],
    ["00000000T", "nif"],
    ["X1234567L", "nie"],
    ["Y1234567X", "nie"],
    ["Z1234567R", "nie"],
    ["K1234567L", "nif"],
    ["B46000006", "cif"],
    ["A58818501", "cif"],
    ["Q2826000H", "cif"],
    ["P0800000B", "cif"],
    ["S2800000H", "cif"],
    ["N0000000J", "cif"],
    ["G12345674", "cif"],
    ["G1234567D", "cif"],
  ])("accepts %s as %s", (value, kind) => {
    expect(taxIdKind(value)).toBe(kind);
    expect(isSpanishTaxId(value)).toBe(true);
  });

  it.each([
    ["12345678A", "wrong NIF letter"],
    ["X1234567A", "wrong NIE letter"],
    ["B46000007", "wrong CIF digit"],
    ["B4600000F", "a letter where B takes a digit"],
    ["Q28260008", "a digit where Q takes a letter"],
    ["G12345675", "wrong digit for a free CIF letter"],
    ["I1234567A", "not an organisation letter"],
    ["1234567Z", "too short"],
    ["B460000060", "too long"],
    ["", "empty"],
    ["ABCDEFGHI", "letters only"],
  ])("refuses %s (%s)", (value) => {
    expect(isSpanishTaxId(value)).toBe(false);
  });

  it("normalises case, spaces, dots and dashes", () => {
    expect(normalizeTaxId(" b-46.000.006 ")).toBe("B46000006");
    expect(taxIdKind("b-46.000.006")).toBe("cif");
    expect(taxIdKind("x 1234567 l")).toBe("nie");
  });

  it("validates a text field with the es_tax_id format, storing the normal form", () => {
    const field = { key: "tax_id", type: "text", label: "x", format: "es_tax_id" } as const;
    expect(checkValue(field, "b-46.000.006")).toEqual({ ok: true, value: "B46000006" });
    expect(checkValue(field, "B46000007")).toEqual({ ok: false, key: "invalidTaxId" });
    expect(checkValue(field, "")).toEqual({ ok: true, value: null });
    expect(checkValue({ ...field, required: true }, " ")).toEqual({ ok: false, key: "required" });
    // Without the format a text field takes any text.
    expect(checkValue({ key: "x", type: "text", label: "x" }, "B46000007").ok).toBe(true);
  });
});
