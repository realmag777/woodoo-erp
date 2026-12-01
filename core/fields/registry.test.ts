// Field type registry (DIRECTRICES 1.6, 4.4, 11, 14.2): per type — validation, parameterised
// filter SQL (identifiers only from the definition), sort, CSV with formula-injection escape,
// JSON Schema and locale formatting in es and en.
import { describe, expect, it } from "vitest";

import { createFormatters } from "../i18n/format";
import { resolveBuiltinField } from "../models/registry";
import type { ModelFieldDef } from "../models/types";
import { allTypesDefinition } from "@/tests/fixtures/models/all-types";

import {
  csvCell,
  csvDateTime,
  csvFileName,
  csvFormatOf,
  csvLine,
  escapeFormula,
  oneLine,
} from "./csv";
import {
  csvValue,
  fieldTypes,
  filterCondition,
  formatValue,
  fromDb,
  jsonSchema,
  parseFilterValue,
  sameFieldValue,
  phoneDigits,
  searchCondition,
  selectExpression,
  sortExpression,
  valueExpression,
  type FormatContext,
} from "./registry";
import { compile } from "./sql";
import { fieldTypeNames, type ResolvedField } from "./types";

const definition = allTypesDefinition("t_unit.all", "app_test.t_unit");
const fields = Object.fromEntries(
  Object.entries(definition.fields).map(([key, def]) => [
    key,
    resolveBuiltinField(key, def as ModelFieldDef),
  ]),
) as Record<string, ResolvedField>;
const f = (key: string) => fields[key] as ResolvedField;

const customText: ResolvedField = {
  type: "text",
  key: "talla",
  label: { es: "Talla" },
  storage: { kind: "custom", key: "talla" },
  custom: true,
  writable: true,
};
const customChoice: ResolvedField = {
  type: "choice",
  key: "size",
  label: { es: "Talla", en: "Size" },
  options: [
    { value: "s", label: { es: "S" } },
    { value: "m", label: { es: "M" } },
  ],
  storage: { kind: "custom", key: "size" },
  custom: true,
  writable: true,
};

function context(locale: "es" | "en"): FormatContext {
  return {
    formatters: createFormatters(locale),
    label: (label) => (typeof label === "string" ? `[${label}]` : (label[locale] ?? "")),
    yes: locale === "es" ? "Sí" : "Yes",
    no: "No",
    relationTitles: new Map([["00000000-0000-4000-8000-000000000001", "Ana"]]),
  };
}

describe("the registry", () => {
  it("has one entry for every field type, and the fixture uses them all", () => {
    expect(Object.keys(fieldTypes).sort()).toEqual([...fieldTypeNames].sort());
    const used = new Set(Object.values(definition.fields).map((field) => field.type));
    expect([...used].sort()).toEqual([...fieldTypeNames].sort());
  });
});

describe("filters (parameterised SQL)", () => {
  it("never puts a filter value into the SQL text", () => {
    const evil = "'); drop table app.core_profiles; --";
    const parsed = parseFilterValue(f("name"), "contains", [evil]);
    expect(parsed.ok).toBe(true);
    const { text, values } = compile(
      filterCondition(f("name"), "contains", parsed.ok ? parsed.value : null),
    );
    expect(text).not.toContain("drop");
    // One parameter per word (round 2, P01), never the text itself.
    expect(text).toMatch(
      /^\(app\.search_text\("t"\."name"\) like '%' \|\| app\.search_text\(\$1::text\)/,
    );
    expect(values).toEqual(evil.split(" ").map((word) => word.replace(/%|_|\\/g, (c) => `\\${c}`)));
    const single = compile(filterCondition(f("name"), "contains", "x%"));
    expect(single.text).toBe(
      `app.search_text("t"."name") like '%' || app.search_text($1::text) || '%'`,
    );
    expect(single.values).toEqual(["x\\%"]);
  });

  it.each([
    ["name", "eq", ["Ana"], `lower("t"."name") = lower($1::text)`],
    ["name", "starts", ["An"], `app.search_text("t"."name") like app.search_text($1::text) || '%'`],
    ["name", "empty", ["1"], `coalesce("t"."name", '') = ''`],
    ["qty", "gte", ["1.5"], `"t"."qty" >= $1::text::numeric`],
    ["price", "lt", ["12.5"], `"t"."price" < $1::text::bigint`],
    ["discount", "neq", ["21"], `("t"."discount" is null or "t"."discount" <> $1::text::numeric)`],
    ["due", "lte", ["2026-11-24"], `"t"."due" <= $1::text::date`],
    ["seen_at", "gt", ["2026-11-24"], `"t"."seen_at" > $1::text::timestamptz`],
    ["active", "eq", ["true"], `coalesce("t"."active", false) = $1::text::boolean`],
    [
      "stage",
      "in",
      ["draft", "sent"],
      `"t"."stage"::text = any(array(select jsonb_array_elements_text($1::text::jsonb)))`,
    ],
    [
      "stage",
      "not_in",
      ["draft"],
      `("t"."stage" is null or not ("t"."stage"::text = any(array(select jsonb_array_elements_text($1::text::jsonb)))))`,
    ],
    [
      "colors",
      "any",
      ["red"],
      `coalesce(to_jsonb("t"."colors"), '[]'::jsonb) ?| array(select jsonb_array_elements_text($1::text::jsonb))`,
    ],
    ["labels", "empty", [""], `coalesce(jsonb_array_length(to_jsonb("t"."labels")), 0) = 0`],
    [
      "owner",
      "in",
      ["00000000-0000-4000-8000-000000000001"],
      `"t"."owner" = any(array(select jsonb_array_elements_text($1::text::jsonb))::uuid[])`,
    ],
    ["stage", "not_empty", [], `"t"."stage" is not null`],
  ] as const)("%s %s → SQL with parameters", (key, operator, raw, expected) => {
    const parsed = parseFilterValue(f(key), operator, raw);
    expect(parsed.ok, `${key} ${operator}`).toBe(true);
    const { text } = compile(filterCondition(f(key), operator, parsed.ok ? parsed.value : null));
    expect(text).toBe(expected);
  });

  it("converts money filters from currency units to cents and checks values by type", () => {
    expect(parseFilterValue(f("price"), "gte", ["12.5"])).toEqual({ ok: true, value: 1250 });
    expect(parseFilterValue(f("qty"), "gte", ["1,5"]).ok).toBe(false);
    expect(parseFilterValue(f("due"), "eq", ["2026-02-30"]).ok).toBe(false);
    expect(parseFilterValue(f("active"), "eq", ["maybe"]).ok).toBe(false);
    expect(parseFilterValue(f("stage"), "in", ["unknown"]).ok).toBe(false);
    expect(parseFilterValue(f("owner"), "in", ["not-a-uuid"]).ok).toBe(false);
    expect(parseFilterValue(f("name"), "contains", ["x".repeat(201)]).ok).toBe(false);
    expect(parseFilterValue(f("name"), "contains", [""]).ok).toBe(false);
    expect(parseFilterValue(f("seen_at"), "gte", ["nope"]).ok).toBe(false);
    expect(parseFilterValue(f("seen_at"), "gte", ["2026-11-24"])).toEqual({
      ok: true,
      value: "2026-11-24T00:00:00.000Z",
    });
    // The picker sends instants in UTC; a time without its zone is refused.
    expect(parseFilterValue(f("seen_at"), "lte", ["2026-11-24T22:59:00.000Z"])).toEqual({
      ok: true,
      value: "2026-11-24T22:59:00.000Z",
    });
    expect(parseFilterValue(f("seen_at"), "lte", ["2026-11-24T10:00+01:00"])).toEqual({
      ok: true,
      value: "2026-11-24T09:00:00.000Z",
    });
    expect(parseFilterValue(f("seen_at"), "lte", ["2026-11-24T10:00"]).ok).toBe(false);
    expect(parseFilterValue(f("seen_at"), "lte", ["2026-13-45T10:00Z"]).ok).toBe(false);
  });

  it("refuses operators a type does not offer", () => {
    expect(parseFilterValue(f("active"), "contains", ["x"]).ok).toBe(false);
    expect(() => filterCondition(f("active"), "contains", "x")).toThrow(TypeError);
  });

  it("filters custom fields through the GIN-friendly containment, key as a parameter", () => {
    const { text, values } = compile(filterCondition(customChoice, "in", ["s", "m"]));
    expect(text).toBe(
      `("t"."custom" @> jsonb_build_object($1::text, $2::text::jsonb) or "t"."custom" @> jsonb_build_object($3::text, $4::text::jsonb))`,
    );
    expect(values).toEqual(["size", '"s"', "size", '"m"']);
    expect(compile(filterCondition(customText, "contains", "M")).text).toBe(
      `app.search_text((("t"."custom" ->> $1::text))) like '%' || app.search_text($2::text) || '%'`,
    );
  });

  it("builds a search over searchable fields and sort expressions where sortable", () => {
    const search = compile(searchCondition([f("name"), f("email")], "an%"));
    expect(search.text).toBe(
      `(app.search_text("t"."name") like '%' || app.search_text($1::text) || '%' or app.search_text("t"."email") like '%' || app.search_text($2::text) || '%')`,
    );
    expect(search.values).toEqual(["an\\%", "an\\%"]);
    expect(compile(searchCondition([], "x")).text).toBe("(false)");
    // Every word, in any order, spaces collapsed (round 2, P01); each word in one of the fields.
    const words = compile(searchCondition([f("name"), f("email")], "  martillo   carpintero "));
    expect(words.text).toBe(
      `((app.search_text("t"."name") like '%' || app.search_text($1::text) || '%' or app.search_text("t"."email") like '%' || app.search_text($2::text) || '%') and (app.search_text("t"."name") like '%' || app.search_text($3::text) || '%' or app.search_text("t"."email") like '%' || app.search_text($4::text) || '%'))`,
    );
    expect(words.values).toEqual(["martillo", "martillo", "carpintero", "carpintero"]);
    // A phone number stays one piece (no "600" here and "101" there).
    expect(compile(searchCondition([f("name")], "600 000 101")).values).toEqual(["600 000 101"]);
    const contains = compile(filterCondition(f("name"), "contains", "tacos nailon"));
    expect(contains.text).toBe(
      `(app.search_text("t"."name") like '%' || app.search_text($1::text) || '%' and app.search_text("t"."name") like '%' || app.search_text($2::text) || '%')`,
    );
    expect(contains.values).toEqual(["tacos", "nailon"]);
    expect(compile(sortExpression(f("name")) as never).text).toBe(`lower("t"."name")`);
    expect(compile(sortExpression(f("price")) as never).text).toBe(`"t"."price"`);
    expect(sortExpression(f("colors"))).toBeNull();
    expect(sortExpression(f("notes"))).toBeNull();
  });

  it("selects values in the audit log's form", () => {
    expect(compile(selectExpression(f("due"))).text).toBe(`("t"."due")::text`);
    expect(compile(selectExpression(f("seen_at"))).text).toBe(`to_jsonb("t"."seen_at") #>> '{}'`);
    expect(compile(selectExpression(f("price"))).text).toBe(`("t"."price")::text`);
    const expression = resolveBuiltinField("email", {
      type: "email",
      label: "x.y",
      readOnly: true,
      expression: "app.user_email(t.user_id)",
    });
    expect(compile(valueExpression(expression)).text).toBe("(app.user_email(t.user_id))");
    expect(expression.writable).toBe(false);
  });
});

describe("read values", () => {
  it("normalises database values per type", () => {
    expect(fromDb(f("qty"), "1.50")).toBe(1.5);
    expect(fromDb(f("price"), "1250")).toBe(1250);
    expect(fromDb(f("due"), new Date("2026-11-24T00:00:00Z"))).toBe("2026-11-24");
    expect(fromDb(f("seen_at"), new Date("2026-11-24T10:00:00Z"))).toBe("2026-11-24T10:00:00.000Z");
    expect(fromDb(f("active"), "true")).toBe(true);
    expect(fromDb(f("colors"), null)).toEqual([]);
    expect(fromDb(f("colors"), ["red"])).toEqual(["red"]);
    expect(fromDb(f("labels"), "nope")).toEqual([]);
    expect(fromDb(f("name"), null)).toBeNull();
    expect(fromDb(f("name"), 7)).toBe("7");
  });

  it("compares instants by time, other values by JSON", () => {
    expect(
      sameFieldValue(f("seen_at"), "2026-11-24T10:00:00+00:00", "2026-11-24T10:00:00.000Z"),
    ).toBe(true);
    expect(sameFieldValue(f("name"), "a", "b")).toBe(false);
    expect(sameFieldValue(f("colors"), ["a"], ["a"])).toBe(true);
  });
});

describe("formatting (DIRECTRICES 4.4)", () => {
  it.each([
    ["price", 123456, "1.234,56 €", "€1,234.56"],
    ["qty", 1234.5, "1.234,5", "1,234.5"],
    ["discount", 21, "21 %", "21%"],
    ["due", "2026-11-24", "24 nov 2026", "24 Nov 2026"],
    ["active", true, "Sí", "Yes"],
    ["stage", "sent", "[test.fixture.sent]", "[test.fixture.sent]"],
    [
      "colors",
      ["red", "blue"],
      "[test.fixture.red], [test.fixture.blue]",
      "[test.fixture.red], [test.fixture.blue]",
    ],
    ["labels", ["a", "b"], "a, b", "a, b"],
    ["owner", "00000000-0000-4000-8000-000000000001", "Ana", "Ana"],
    ["name", null, "", ""],
  ] as const)("%s → es %j, en %j", (key, value, es, en) => {
    expect(formatValue(f(key), value, context("es")).replace(/ | /g, " ")).toBe(es);
    expect(formatValue(f(key), value, context("en")).replace(/ | /g, " ")).toBe(en);
  });

  it("formats an instant in the company time zone", () => {
    expect(formatValue(f("seen_at"), "2026-11-24T10:05:00Z", context("es"))).toContain("11:05");
  });

  it("labels custom choices in the active language", () => {
    expect(formatValue(customChoice, "s", context("es"))).toBe("S");
    expect(formatValue(customChoice, "zz", context("es"))).toBe("zz");
  });
});

describe("CSV (DIRECTRICES 14.2)", () => {
  it.each([
    ["=SUM(A1:A2)", "'=SUM(A1:A2)"],
    ["+34 600", "'+34 600"],
    ["-1+2", "'-1+2"],
    ["@cmd", "'@cmd"],
    ["\tx", "'\tx"],
    ["\rx", "'\rx"],
    ["Ana", "Ana"],
  ])("neutralises formula text %j", (text, escaped) => {
    expect(escapeFormula(text)).toBe(escaped);
  });

  it("quotes cells with commas, quotes and line breaks", () => {
    expect(csvCell('a,"b"\nc')).toBe('"a,""b""\nc"');
    expect(csvLine(["=1", "-5", "x"], [true, false, true])).toBe("'=1,-5,x\r\n");
    expect(csvLine(["=1"])).toBe("'=1\r\n");
    // Spanish: ";" separates cells (a comma inside one needs no quotes, a ";" does); a line break
    // inside a value is joined with ", " so every record is one line (J05).
    const semicolon = { separator: ";" } as const;
    expect(csvLine(["a,b", "c;d", "Calle 1\nValencia"], undefined, semicolon)).toBe(
      'a,b;"c;d";Calle 1, Valencia\r\n',
    );
    expect(oneLine("\nPaseo 45 \r\n 46730 Gandía\n")).toBe("Paseo 45, 46730 Gandía");
    expect(csvLine(["\n=1"], [true])).toBe("'=1\r\n");
    // A postcode keeps its leading zero in a spreadsheet; numbers we write are left alone.
    expect(csvLine(["03114", "46520", "0", "007"], [true, true, true, false], semicolon)).toBe(
      '"=""03114""";46520;0;007\r\n',
    );
    expect(csvDateTime("2026-07-01T10:00:00Z", { timeZone: "Europe/Madrid" })).toBe(
      "2026-07-01 12:00:00",
    );
    expect(csvDateTime("not a date", { timeZone: "UTC" })).toBe("not a date");
    // File names in the person's language, without accents (round 2 L12).
    const day = new Date("2026-12-01T10:00:00Z");
    expect(csvFileName("Categorías de productos", "categories", day)).toBe(
      "categorias-de-productos-2026-12-01.csv",
    );
    expect(csvFileName("Registro de auditoría", "audit", day)).toBe(
      "registro-de-auditoria-2026-12-01.csv",
    );
    expect(csvFileName("…", "invoices", day)).toBe("invoices-2026-12-01.csv");
  });

  it("serialises values per type: numbers plain, labels for choices", () => {
    const ctx = context("es");
    expect(csvValue(f("price"), -1250, ctx)).toBe("-12.50");
    expect(csvValue(f("qty"), 1.5, ctx)).toBe("1.5");
    expect(csvValue(f("due"), "2026-11-24", ctx)).toBe("2026-11-24");
    expect(csvValue(f("colors"), ["red", "green"], ctx)).toBe(
      "[test.fixture.red], [test.fixture.green]",
    );
    expect(csvValue(f("labels"), ["a", "b"], ctx)).toBe("a, b");
    // The Spanish format: decimal comma, no grouping; instants as local wall time (J05).
    const spanish = csvFormatOf("es", "Europe/Madrid");
    expect(spanish).toEqual({ separator: ";", decimal: ",", timeZone: "Europe/Madrid" });
    expect(csvFormatOf("en", "Europe/Madrid").separator).toBe(",");
    expect(csvValue(f("price"), -123450, ctx, spanish)).toBe("-1234,50");
    expect(csvValue(f("qty"), 1.5, ctx, spanish)).toBe("1,5");
    expect(csvValue(f("seen_at"), "2026-11-30T18:55:34Z", ctx, spanish)).toBe(
      "2026-11-30 19:55:34",
    );
    expect(csvValue(f("active"), false, ctx)).toBe("No");
    expect(csvValue(f("name"), null, ctx)).toBe("");
    expect(fieldTypes.money.textual).toBe(false);
    expect(fieldTypes.text.textual).toBe(true);
  });
});

describe("JSON Schema", () => {
  it("describes each type, nullable unless required", () => {
    expect(jsonSchema(f("name"))).toEqual({ type: "string", maxLength: 100 });
    expect(jsonSchema(f("email"))).toEqual({ type: ["string", "null"], format: "email" });
    expect(jsonSchema(f("notes"))).toEqual({
      type: ["string", "null"],
      contentMediaType: "text/plain",
    });
    expect(jsonSchema(f("qty"))).toEqual({
      type: ["number", "null"],
      multipleOf: 0.01,
      minimum: 0,
    });
    expect(jsonSchema(f("price"))).toEqual({
      type: ["integer", "null"],
      "x-unit": "cents",
      "x-currency": "EUR",
      minimum: 0,
    });
    expect(jsonSchema(f("discount"))).toMatchObject({ minimum: 0, maximum: 100 });
    expect(jsonSchema(f("due"))).toEqual({ type: ["string", "null"], format: "date" });
    expect(jsonSchema(f("seen_at"))).toEqual({ type: ["string", "null"], format: "date-time" });
    expect(jsonSchema(f("active"))).toEqual({ type: "boolean" });
    expect(jsonSchema(f("stage"))).toEqual({
      type: ["string", "null"],
      enum: ["draft", "sent", "cancelled"],
    });
    expect(jsonSchema(f("colors"))).toMatchObject({ type: "array", uniqueItems: true });
    expect(jsonSchema(f("owner"))).toEqual({
      type: ["string", "null"],
      format: "uuid",
      "x-relation": "core.user",
    });
    expect(jsonSchema(f("labels"))).toMatchObject({ type: "array", maxItems: 20 });
    expect(jsonSchema(customChoice)).toEqual({ type: ["string", "null"], enum: ["s", "m"] });
  });
});

describe("search: accents, case and phone digits (user testing C01)", () => {
  it("reads phone-like text as its digits, without the Spanish prefix", () => {
    expect(phoneDigits("600 000 101")).toBe("600000101");
    expect(phoneDigits("+34 600-000-101")).toBe("600000101");
    expect(phoneDigits("0034 600 000 101")).toBe("600000101");
    expect(phoneDigits("(96) 123 45 67")).toBe("961234567");
    expect(phoneDigits("12345")).toBeNull();
    expect(phoneDigits("Martinez")).toBeNull();
    expect(phoneDigits("B46972311")).toBeNull();
  });

  it("adds a digits match for phone and tags fields only", () => {
    const phones = { ...f("labels"), key: "phones" } as ResolvedField;
    const search = compile(searchCondition([f("name"), phones], "600 000 101"));
    expect(search.text).toContain(`app.search_digits((to_jsonb("t"."labels"))::text)`);
    expect(search.text).not.toContain(`app.search_digits("t"."name")`);
    expect(search.values).toContain("600000101");
    // Plain text: no digits condition at all.
    expect(compile(searchCondition([phones], "Martinez")).text).not.toContain("search_digits");
  });
});
