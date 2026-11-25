import { describe, expect, it } from "vitest";

import { isoToLocalDateTime, localDateTimeToIso } from "./dates";

import { formatInput, parseInput, parseLocaleNumber, UNREADABLE } from "./input";
import type { FieldDef } from "./types";
import { checkValue, issueParams, isEmptyValue, type ValueField } from "./validate";

const field = (def: FieldDef, key = "x"): ValueField => ({ ...def, key });
const ok = (f: ValueField, value: unknown) => checkValue(f, value);
const keyOf = (f: ValueField, value: unknown) => checkValue(f, value).key;

describe("value validation per type", () => {
  it("text: trims, required, length bounds", () => {
    const name = field({ type: "text", label: "a.b", required: true, min: 2, max: 5 });
    expect(ok(name, "  Ana ")).toEqual({ ok: true, value: "Ana" });
    expect(keyOf(name, "   ")).toBe("required");
    expect(keyOf(name, null)).toBe("required");
    expect(keyOf(name, "A")).toBe("tooShort");
    expect(keyOf(name, "Alberto")).toBe("tooLong");
    expect(keyOf(name, 12)).toBe("invalid");
    expect(issueParams(name, "tooLong")).toEqual({ max: 5 });
    expect(issueParams(name, "tooShort")).toEqual({ min: 2 });
    const plain = field({ type: "text", label: "a.b" });
    expect(ok(plain, "")).toEqual({ ok: true, value: null });
    expect(issueParams(plain, "tooLong")).toEqual({ max: 200 });
  });

  it("email and phone", () => {
    const email = field({ type: "email", label: "a.b" });
    expect(ok(email, "ana@empresa.com").ok).toBe(true);
    expect(keyOf(email, "ana@")).toBe("invalidEmail");
    const phone = field({ type: "phone", label: "a.b" });
    expect(ok(phone, "+34 600 000 000").ok).toBe(true);
    expect(keyOf(phone, "call me")).toBe("invalidPhone");
  });

  it("number: decimals, precision and bounds", () => {
    const qty = field({ type: "number", label: "a.b", precision: 5, scale: 1, min: 0 });
    expect(ok(qty, 12.5)).toEqual({ ok: true, value: 12.5 });
    expect(keyOf(qty, 1.25)).toBe("tooManyDecimals");
    expect(keyOf(qty, 10000)).toBe("tooBig");
    expect(keyOf(qty, -1)).toBe("tooSmall");
    expect(keyOf(qty, "12")).toBe("invalidNumber");
    expect(keyOf(qty, Number.NaN)).toBe("invalidNumber");
    expect(issueParams(qty, "tooSmall")).toEqual({ min: 0 });
    expect(issueParams(qty, "tooManyDecimals")).toEqual({ scale: 1 });
    expect(keyOf(qty, 1e-7)).toBe("tooManyDecimals");
  });

  it("money: integer cents only, bounds shown in currency units", () => {
    const price = field({ type: "money", label: "a.b", min: 100 });
    expect(ok(price, 1250).ok).toBe(true);
    expect(keyOf(price, 12.5)).toBe("tooManyDecimals");
    expect(keyOf(price, 50)).toBe("tooSmall");
    expect(issueParams(price, "tooSmall")).toEqual({ min: 1 });
    expect(issueParams(price, "tooManyDecimals")).toEqual({ scale: 2 });
  });

  it("percent", () => {
    const pct = field({ type: "percent", label: "a.b", max: 100 });
    expect(ok(pct, 21).ok).toBe(true);
    expect(keyOf(pct, 101)).toBe("tooBig");
    expect(keyOf(pct, 1e7)).toBe("invalidNumber");
    expect(issueParams(pct, "tooBig")).toEqual({ max: 100 });
    expect(issueParams(pct, "tooSmall")).toEqual({});
  });

  it("date and datetime", () => {
    const day = field({ type: "date", label: "a.b" });
    expect(ok(day, "2026-11-24").ok).toBe(true);
    expect(keyOf(day, "2026-02-30")).toBe("invalidDate");
    expect(keyOf(day, "24/11/2026")).toBe("invalidDate");
    const at = field({ type: "datetime", label: "a.b" });
    expect(ok(at, "2026-11-24T10:00:00Z").ok).toBe(true);
    expect(ok(at, "2026-11-24T10:00:00.123+01:00").ok).toBe(true);
    expect(keyOf(at, "2026-11-24 10:00")).toBe("invalidDate");
  });

  it("boolean, choice, multichoice, relation, tags", () => {
    expect(ok(field({ type: "boolean", label: "a.b" }), false)).toEqual({ ok: true, value: false });
    expect(keyOf(field({ type: "boolean", label: "a.b" }), "yes")).toBe("invalid");
    const options = [
      { value: "a", label: "x.a" },
      { value: "b", label: "x.b" },
    ];
    const choice = field({ type: "choice", label: "a.b", options });
    expect(ok(choice, "a").ok).toBe(true);
    expect(keyOf(choice, "z")).toBe("invalidChoice");
    const multi = field({ type: "multichoice", label: "a.b", options, required: true });
    expect(ok(multi, ["a", "b"]).ok).toBe(true);
    expect(keyOf(multi, ["a", "a"])).toBe("invalidChoice");
    expect(keyOf(multi, ["z"])).toBe("invalidChoice");
    expect(keyOf(multi, [])).toBe("required");
    expect(ok(field({ type: "multichoice", label: "a.b", options }), [])).toEqual({
      ok: true,
      value: [],
    });
    const relation = field({ type: "relation", label: "a.b", target: "core.user" });
    expect(ok(relation, "00000000-0000-4000-8000-000000000001").ok).toBe(true);
    expect(keyOf(relation, "1")).toBe("invalid");
    const tags = field({ type: "tags", label: "a.b", maxItems: 2 });
    expect(ok(tags, [" vip ", "eu"])).toEqual({ ok: true, value: ["vip", "eu"] });
    expect(keyOf(tags, ["a", "b", "c"])).toBe("tooManyItems");
    expect(keyOf(tags, ["x".repeat(41)])).toBe("tooLong");
    expect(issueParams(tags, "tooManyItems")).toEqual({ max: 2 });
    expect(issueParams(tags, "tooLong")).toEqual({ max: 40 });
    expect(issueParams(tags, "required")).toEqual({});
  });

  it("knows empty values", () => {
    expect([null, undefined, "", "  ", []].every(isEmptyValue)).toBe(true);
    expect([0, false, "a", ["a"]].some(isEmptyValue)).toBe(false);
  });
});

describe("form input parsing", () => {
  const es = { locale: "es", timeZone: "Europe/Madrid" };
  const en = { locale: "en", timeZone: "Europe/Madrid" };

  it("reads locale numbers", () => {
    expect(parseLocaleNumber("1.234,56", "es")).toBe(1234.56);
    expect(parseLocaleNumber("12.50", "es")).toBe(12.5);
    expect(parseLocaleNumber("1,234.56", "en")).toBe(1234.56);
    expect(parseLocaleNumber("", "es")).toBeNull();
    expect(parseLocaleNumber("12a", "es")).toBeNull();
  });

  it("types input by field type", () => {
    expect(parseInput({ type: "money", label: "a" }, "12,50", es)).toBe(1250);
    expect(parseInput({ type: "number", label: "a" }, "", es)).toBeNull();
    expect(parseInput({ type: "number", label: "a" }, "doce", es)).toBe(UNREADABLE);
    expect(parseInput({ type: "boolean", label: "a" }, "on", es)).toBe(true);
    expect(parseInput({ type: "boolean", label: "a" }, null, es)).toBe(false);
    expect(
      parseInput({ type: "multichoice", label: "a", options: [] }, ["a", " ", "b"], es),
    ).toEqual(["a", "b"]);
    expect(parseInput({ type: "multichoice", label: "a", options: [] }, "a", es)).toEqual(["a"]);
    expect(parseInput({ type: "tags", label: "a" }, "vip, eu ,", es)).toEqual(["vip", "eu"]);
    expect(parseInput({ type: "tags", label: "a" }, ["a,b"], es)).toEqual(["a", "b"]);
    expect(parseInput({ type: "text", label: "a" }, ["  x "], es)).toBe("x");
    expect(parseInput({ type: "datetime", label: "a" }, "2026-01-15T10:30", es)).toBe(
      "2026-01-15T09:30:00.000Z",
    );
    expect(parseInput({ type: "datetime", label: "a" }, "mañana", es)).toBe(UNREADABLE);
    expect(parseInput({ type: "datetime", label: "a" }, "", es)).toBeNull();
  });

  it("converts local date-times in the company time zone, across DST", () => {
    expect(localDateTimeToIso("2026-07-15T10:30", "Europe/Madrid")).toBe(
      "2026-07-15T08:30:00.000Z",
    );
    expect(isoToLocalDateTime("2026-07-15T08:30:00.000Z", "Europe/Madrid")).toBe(
      "2026-07-15T10:30",
    );
    expect(isoToLocalDateTime("nope", "Europe/Madrid")).toBe("");
  });

  it("shows stored values in inputs", () => {
    expect(formatInput({ type: "money", label: "a" }, 1250, es)).toBe("12,50");
    expect(formatInput({ type: "money", label: "a" }, 1250, en)).toBe("12.50");
    expect(formatInput({ type: "number", label: "a" }, 1.5, es)).toBe("1,5");
    expect(formatInput({ type: "number", label: "a" }, "x", es)).toBe("");
    expect(formatInput({ type: "tags", label: "a" }, ["a", "b"], es)).toBe("a, b");
    expect(formatInput({ type: "boolean", label: "a" }, true, es)).toBe("true");
    expect(formatInput({ type: "datetime", label: "a" }, "2026-01-15T09:30:00Z", es)).toBe(
      "15/01/2026 10:30",
    );
    expect(formatInput({ type: "date", label: "a" }, "2026-01-15", en)).toBe("15/01/2026");
    expect(formatInput({ type: "text", label: "a" }, null, es)).toBe("");
    expect(formatInput({ type: "text", label: "a" }, 3, es)).toBe("");
  });
});
