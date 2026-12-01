import { describe, expect, it } from "vitest";

import { formIssues, inputIssue } from "@/core/fields/check-input";
import type { ClientField } from "@/core/fields/client";

import { needsErrorSummary, SUMMARY_MIN_FIELDS, summaryItems } from "./error-summary";

const es = { locale: "es", timeZone: "Europe/Madrid" };

const field = (key: string, extra: Partial<ClientField> & Pick<ClientField, "type">) =>
  ({ key, label: key, required: false, writable: true, ...extra }) as ClientField;

describe("form error summary", () => {
  it("is for forms with more than 6 fields", () => {
    expect(SUMMARY_MIN_FIELDS).toBe(7);
    expect(needsErrorSummary(6)).toBe(false);
    expect(needsErrorSummary(7)).toBe(true);
    expect(needsErrorSummary(0)).toBe(false);
  });

  it("lists errors in form order with labels, joining several messages", () => {
    const items = summaryItems(
      ["name", "tax_id", "city", "name"],
      { name: "Nombre", tax_id: "NIF/CIF", city: "Ciudad" },
      { city: ["Demasiado largo"], name: ["Obligatorio", "  "], other: ["x"], tax_id: ["A", "B"] },
    );
    expect(items).toEqual([
      { key: "name", label: "Nombre", message: "Obligatorio" },
      { key: "tax_id", label: "NIF/CIF", message: "A B" },
      { key: "city", label: "Ciudad", message: "Demasiado largo" },
    ]);
  });

  it("falls back to the key when a label is missing, and lists nothing without errors", () => {
    expect(summaryItems(["a"], {}, { a: ["x"] })).toEqual([{ key: "a", label: "a", message: "x" }]);
    expect(summaryItems(["a", "b"], { a: "A" }, {})).toEqual([]);
  });
});

describe("client checks of form input (the summary's source on a blocked submit)", () => {
  const name = field("company_name", { type: "text", required: true, max: 120 });
  const tax = field("tax_id", { type: "text", format: "es_tax_id", max: 20 });
  const founded = field("founded", { type: "date" });
  const meeting = field("meeting", { type: "datetime" });
  const size = field("size", { type: "number", min: 1 });
  const tags = field("tags", { type: "multichoice", options: [{ value: "a", label: "A" }] });
  const active = field("active", { type: "boolean" });
  const shown = field("email", { type: "email", writable: false });

  function values(entries: Record<string, string | string[]>) {
    return {
      get: (key: string) => {
        const value = entries[key];
        return Array.isArray(value) ? value[0] : value;
      },
      getAll: (key: string) => {
        const value = entries[key];
        return Array.isArray(value) ? value : value === undefined ? [] : [value];
      },
    };
  }

  it("finds each refused field with its rule and parameters, in order", () => {
    const issues = formIssues(
      [name, tax, founded, meeting, size, tags, active, shown],
      values({
        company_name: "",
        tax_id: "X1234",
        founded: "31/02/2026",
        meeting: "25/11/2026 25:00",
        size: "0",
        tags: ["a", "zz"],
        email: "not checked",
      }),
      es,
    );
    expect(issues.map((issue) => [issue.key, issue.rule])).toEqual([
      ["company_name", "required"],
      ["tax_id", "invalidTaxId"],
      ["founded", "invalidDate"],
      ["meeting", "invalidDateTime"],
      ["size", "tooSmall"],
      ["tags", "invalidChoice"],
    ]);
    expect(issues.find((issue) => issue.key === "size")?.params).toEqual({ min: 1 });
  });

  it("accepts valid input: dates in the locale's format, numbers with a decimal comma", () => {
    expect(
      formIssues(
        [name, founded, meeting, size],
        values({
          company_name: "Acme",
          founded: "25/11/2026",
          meeting: "25/11/2026 14:30",
          size: "2,5",
        }),
        es,
      ),
    ).toEqual([]);
    expect(inputIssue(size, "abc", es)).toEqual({ rule: "invalidNumber", params: {} });
    expect(inputIssue(name, null, es)).toEqual({ rule: "required", params: {} });
    expect(inputIssue(active, true, es)).toBeNull();
  });
});
