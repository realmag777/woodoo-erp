// The field type registry (DIRECTRICES 1.6, 11): one entry per type with everything a surface
// needs — validation (validate.ts), storage expression, filter operators with parameterised
// SQL, sort expression, CSV serialisation, JSON Schema and locale formatting. Built-in and
// custom fields use the same entries; list cells and form inputs are the React side of the
// same registry (components/registry.tsx, keyed by the same type names).
import type { Locale } from "../i18n/config";
import type { Formatters } from "../i18n/format";

import { csvDateTime, csvNumber, defaultCsvFormat, type CsvFormat } from "./csv";
import { searchWords } from "./relation-choices";
import { Fragment, ident, join, sql, trusted, escapeLike } from "./sql";
import {
  listOperators,
  valuelessOperators,
  type ChoiceOption,
  type FieldTypeName,
  type FilterOperator,
  type LabelSource,
  type ResolvedField,
} from "./types";
import { isCalendarDate } from "./validate";

/** Alias of the model table in generated queries. */
export const TABLE_ALIAS = "t";

export type JsonSchema = Readonly<Record<string, unknown>>;

/** What formatting needs from the request: locale formatters and translations. */
export interface FormatContext {
  readonly formatters: Formatters;
  /** Text of a label (i18n key or per-language text) in the active language. */
  readonly label: (label: LabelSource) => string;
  readonly yes: string;
  readonly no: string;
  /** Titles of related records by id (relation fields), resolved under RLS. */
  readonly relationTitles?: ReadonlyMap<string, string>;
  /** The active language, when known (names of countries in a snapshot address). */
  readonly locale?: Locale;
}

export type FilterValue = string | number | boolean | readonly string[] | null;

export type FilterParse =
  { readonly ok: true; readonly value: FilterValue } | { readonly ok: false };

/** The data family of a type: decides storage casts, operators and SQL. */
type Family =
  "text" | "numeric" | "money" | "date" | "datetime" | "boolean" | "choice" | "list" | "relation";

export interface FieldType {
  readonly name: FieldTypeName;
  readonly family: Family;
  /** Filter operators offered for this type (UI and query validation). */
  readonly operators: readonly FilterOperator[];
  /** Included in the list's free-text search. */
  readonly searchable: boolean;
  /** Can order a list. */
  readonly sortable: boolean;
  /** CSV cells of this type hold user text (formula-injection escape, 14.2). */
  readonly textual: boolean;
  /** Right-aligned with tabular figures in tables (docs/design.md 7). */
  readonly numeric: boolean;
}

const textOps: FilterOperator[] = ["contains", "eq", "neq", "starts", "empty", "not_empty"];
const rangeOps: FilterOperator[] = ["eq", "neq", "gt", "gte", "lt", "lte", "empty", "not_empty"];
const datetimeOps: FilterOperator[] = ["gt", "gte", "lt", "lte", "empty", "not_empty"];

function entry(
  name: FieldTypeName,
  family: Family,
  operators: FilterOperator[],
  flags: Partial<Pick<FieldType, "searchable" | "sortable" | "textual" | "numeric">> = {},
): FieldType {
  return {
    name,
    family,
    operators,
    searchable: flags.searchable ?? false,
    sortable: flags.sortable ?? true,
    textual: flags.textual ?? false,
    numeric: flags.numeric ?? false,
  };
}

export const fieldTypes: Readonly<Record<FieldTypeName, FieldType>> = {
  text: entry("text", "text", textOps, { searchable: true, textual: true }),
  longtext: entry("longtext", "text", ["contains", "empty", "not_empty"], {
    searchable: true,
    sortable: false,
    textual: true,
  }),
  email: entry("email", "text", textOps, { searchable: true, textual: true }),
  phone: entry("phone", "text", textOps, { searchable: true, textual: true }),
  number: entry("number", "numeric", rangeOps, { numeric: true }),
  money: entry("money", "money", rangeOps, { numeric: true }),
  percent: entry("percent", "numeric", rangeOps, { numeric: true }),
  date: entry("date", "date", rangeOps),
  datetime: entry("datetime", "datetime", datetimeOps),
  boolean: entry("boolean", "boolean", ["eq"]),
  choice: entry("choice", "choice", ["in", "not_in", "empty", "not_empty"], { textual: true }),
  multichoice: entry("multichoice", "list", ["any", "empty", "not_empty"], {
    sortable: false,
    textual: true,
  }),
  relation: entry("relation", "relation", ["in", "empty", "not_empty"], { textual: true }),
  // Searchable: a contact's phone numbers are tags, and people search by them (C01).
  tags: entry("tags", "list", ["any", "empty", "not_empty"], {
    searchable: true,
    sortable: false,
    textual: true,
  }),
};

export function fieldType(name: FieldTypeName): FieldType {
  return fieldTypes[name];
}

// --- Storage expressions ---------------------------------------------------------------------

const customCasts: Readonly<Record<Family, string>> = {
  text: "",
  numeric: "::numeric",
  money: "::bigint",
  date: "::date",
  datetime: "::timestamptz",
  boolean: "::boolean",
  choice: "",
  list: "",
  relation: "::uuid",
};

/**
 * The SQL value of a field in the row aliased `t`: a column, a code-defined expression, or a
 * key of the `custom` JSONB cast to the type. List types (multichoice, tags) are always jsonb
 * arrays here, whatever their storage, so one set of operators serves both.
 */
export function valueExpression(field: ResolvedField): Fragment {
  const family = fieldTypes[field.type].family;
  switch (field.storage.kind) {
    case "column": {
      const column = sql`${ident(TABLE_ALIAS, field.storage.column)}`;
      return family === "list" ? sql`to_jsonb(${column})` : column;
    }
    case "expression":
      return sql`(${trusted(field.storage.sql)})`;
    case "custom": {
      const custom = ident(TABLE_ALIAS, "custom");
      if (family === "list") return sql`(${custom} -> ${field.storage.key}::text)`;
      return sql`((${custom} ->> ${field.storage.key}::text)${trusted(customCasts[family])})`;
    }
  }
}

/**
 * How a field is selected for reading, so values come back in the form the audit log stores
 * them (to_jsonb): dates as YYYY-MM-DD, instants as Postgres' ISO text, numbers exact. Custom
 * fields are read with the whole `custom` column.
 */
export function selectExpression(field: ResolvedField): Fragment {
  const value = valueExpression(field);
  switch (fieldTypes[field.type].family) {
    case "date":
      return sql`(${value})::text`;
    case "datetime":
      return sql`to_jsonb(${value}) #>> '{}'`;
    case "numeric":
    case "money":
      return sql`(${value})::text`;
    default:
      return value;
  }
}

// --- Normalising read values ------------------------------------------------------------------

/** A value as read from the database (or the custom JSON) in its canonical JS form. */
export function fromDb(field: ResolvedField, raw: unknown): unknown {
  if (raw === null || raw === undefined) {
    const family = fieldTypes[field.type].family;
    if (family === "list") return [];
    // A custom yes/no stores only "yes" (11.1): no key reads as "no".
    return family === "boolean" && field.storage.kind === "custom" ? false : null;
  }
  switch (fieldTypes[field.type].family) {
    case "numeric":
    case "money":
      return typeof raw === "number" ? raw : Number(raw);
    case "datetime":
      return raw instanceof Date ? raw.toISOString() : String(raw);
    case "date":
      return raw instanceof Date ? raw.toISOString().slice(0, 10) : String(raw);
    case "boolean":
      return raw === true || raw === "true";
    case "list":
      return Array.isArray(raw) ? raw.map(String) : [];
    default:
      return String(raw);
  }
}

/** Equal for the type (two spellings of one instant are equal). */
export function sameFieldValue(field: ResolvedField, a: unknown, b: unknown): boolean {
  if (
    fieldTypes[field.type].family === "datetime" &&
    typeof a === "string" &&
    typeof b === "string"
  ) {
    return Date.parse(a) === Date.parse(b);
  }
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

// --- Filters -----------------------------------------------------------------------------------

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FILTER_TEXT_MAX = 200;
const instantPattern = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}:\d{2}))?$/;
const FILTER_LIST_MAX = 50;

function options(field: ResolvedField): readonly ChoiceOption[] {
  return field.type === "choice" || field.type === "multichoice" ? field.options : [];
}

/**
 * Reads a filter value from the URL (text) for `operator` on `field`. Numbers use "." as the
 * decimal point; money is given in currency units ("12.5" = 12,50 €) and becomes cents.
 */
export function parseFilterValue(
  field: ResolvedField,
  operator: FilterOperator,
  raw: readonly string[],
): FilterParse {
  const type = fieldTypes[field.type];
  if (!type.operators.includes(operator)) return { ok: false };
  if (valuelessOperators.includes(operator)) return { ok: true, value: null };
  const values = raw.map((value) => value.trim()).filter((value) => value !== "");
  if (values.length === 0) return { ok: false };

  if (listOperators.includes(operator)) {
    if (values.length > FILTER_LIST_MAX) return { ok: false };
    const unique = [...new Set(values)];
    if (type.family === "choice" || field.type === "multichoice") {
      const known = options(field).map((option) => option.value);
      if (!unique.every((value) => known.includes(value))) return { ok: false };
    } else if (type.family === "relation") {
      if (!unique.every((value) => uuidPattern.test(value))) return { ok: false };
    } else if (!unique.every((value) => value.length <= FILTER_TEXT_MAX)) {
      return { ok: false };
    }
    return { ok: true, value: unique };
  }

  const value = values[0] as string;
  switch (type.family) {
    case "text":
      return value.length <= FILTER_TEXT_MAX ? { ok: true, value } : { ok: false };
    case "numeric":
    case "money": {
      if (!/^[+-]?(\d+(\.\d+)?|\.\d+)$/.test(value)) return { ok: false };
      const number = Number(value);
      if (!Number.isFinite(number)) return { ok: false };
      return { ok: true, value: type.family === "money" ? Math.round(number * 100) : number };
    }
    case "date":
      return isCalendarDate(value) ? { ok: true, value } : { ok: false };
    case "datetime":
      // A day (midnight UTC) or an instant with its zone: a wall-clock time without one would
      // be read in the server's own time zone.
      return instantPattern.test(value) && !Number.isNaN(Date.parse(value))
        ? { ok: true, value: new Date(value).toISOString() }
        : { ok: false };
    case "boolean":
      return value === "true" || value === "false"
        ? { ok: true, value: value === "true" }
        : { ok: false };
    default:
      return { ok: false };
  }
}

const comparisons: Partial<Record<FilterOperator, string>> = {
  eq: "=",
  neq: "<>",
  gt: ">",
  gte: ">=",
  lt: "<",
  lte: "<=",
};

const valueCasts: Readonly<Record<Family, string>> = {
  text: "::text",
  numeric: "::numeric",
  money: "::bigint",
  date: "::date",
  datetime: "::timestamptz",
  boolean: "::boolean",
  choice: "::text",
  list: "::text",
  relation: "::uuid",
};

/** A list parameter: sent as JSON text, unpacked in SQL (never spliced). */
function textArray(values: readonly string[]): Fragment {
  return sql`array(select jsonb_array_elements_text(${JSON.stringify(values)}::text::jsonb))`;
}

/** Containment on the `custom` column, which its GIN index serves (DIRECTRICES 11.1, 11.5). */
function customContains(key: string, json: unknown): Fragment {
  return sql`${ident(TABLE_ALIAS, "custom")} @> jsonb_build_object(${key}::text, ${JSON.stringify(json)}::text::jsonb)`;
}

/**
 * The SQL condition of a filter. Identifiers come from the field's definition; the value is
 * always a parameter. Call with a value from parseFilterValue.
 */
export function filterCondition(
  field: ResolvedField,
  operator: FilterOperator,
  value: FilterValue,
): Fragment {
  const type = fieldTypes[field.type];
  if (!type.operators.includes(operator)) {
    throw new TypeError(`operator ${operator} is not offered by ${field.type}`);
  }
  const expr = valueExpression(field);
  // Through text: the driver serialises a parameter by its inferred type, and text is exact.
  const cast = trusted(`::text${valueCasts[type.family]}`);
  const custom = field.storage.kind === "custom" ? field.storage.key : null;

  switch (operator) {
    case "empty":
      if (type.family === "list") return sql`coalesce(jsonb_array_length(${expr}), 0) = 0`;
      if (type.family === "text") return sql`coalesce(${expr}, '') = ''`;
      return sql`${expr} is null`;
    case "not_empty":
      if (type.family === "list") return sql`coalesce(jsonb_array_length(${expr}), 0) > 0`;
      if (type.family === "text") return sql`coalesce(${expr}, '') <> ''`;
      return sql`${expr} is not null`;
    case "contains":
      return textSearchMatch(expr, String(value));
    case "starts":
      return sql`app.search_text(${expr}) like app.search_text(${escapeLike(String(value))}::text) || '%'`;
    case "in": {
      const values = value as readonly string[];
      if (custom !== null)
        return sql`(${join(
          values.map((v) => customContains(custom, v)),
          " or ",
        )})`;
      return sql`${expr}${trusted(type.family === "relation" ? "" : "::text")} = any(${type.family === "relation" ? sql`${textArray(values)}::uuid[]` : textArray(values)})`;
    }
    case "not_in":
      return sql`(${expr} is null or not (${expr}::text = any(${textArray(value as readonly string[])})))`;
    case "any": {
      const values = value as readonly string[];
      if (custom !== null) {
        return sql`(${join(
          values.map((v) => customContains(custom, [v])),
          " or ",
        )})`;
      }
      return sql`coalesce(${expr}, '[]'::jsonb) ?| ${textArray(values)}`;
    }
    case "eq":
      if (type.family === "text") return sql`lower(${expr}) = lower(${String(value)}::text)`;
      if (type.family === "boolean") {
        if (custom !== null && value === true) return customContains(custom, true);
        return sql`coalesce(${expr}, false) = ${String(value)}::text::boolean`;
      }
      // A custom number, amount or day: containment, which the GIN index serves (11.5). JSON
      // numbers compare by value (5 = 5.0); days are stored as YYYY-MM-DD text.
      if (custom !== null && (type.family === "numeric" || type.family === "money")) {
        return customContains(custom, Number(value));
      }
      if (custom !== null && type.family === "date") return customContains(custom, String(value));
      return sql`${expr} = ${String(value)}${cast}`;
    case "neq":
      if (type.family === "text") {
        return sql`(${expr} is null or lower(${expr}) <> lower(${String(value)}::text))`;
      }
      return sql`(${expr} is null or ${expr} <> ${String(value)}${cast})`;
    default: {
      const comparison = comparisons[operator] as string;
      return sql`${expr} ${trusted(comparison)} ${String(value)}${cast}`;
    }
  }
}

/** The ORDER BY expression of a sortable field (nulls last; id tiebreak added by the caller). */
export function sortExpression(field: ResolvedField): Fragment | null {
  const type = fieldTypes[field.type];
  if (!type.sortable) return null;
  const expr = valueExpression(field);
  return type.family === "text" ? sql`lower(${expr})` : expr;
}

/**
 * The digits to look for when the search text reads as a phone number ("600 000 101",
 * "+34 600-000-101"): at least 6 digits and nothing but digits, spaces, +, -, ., / and
 * parentheses. A Spanish country prefix (34 / 0034) is dropped, so a number saved with or
 * without it is found either way. Null for any other text.
 */
export function phoneDigits(text: string): string | null {
  if (!/^[\d\s+().\-/]+$/.test(text)) return null;
  let digits = text.replace(/\D/g, "");
  if (digits.length < 6) return null;
  if (digits.length > 9 && digits.startsWith("0034")) digits = digits.slice(4);
  else if (digits.length > 9 && digits.startsWith("34")) digits = digits.slice(2);
  return digits;
}

/** A text expression contains one piece of text, ignoring case and accents. */
function containsText(expr: Fragment, text: string): Fragment {
  return sql`app.search_text(${expr}) like '%' || app.search_text(${escapeLike(text)}::text) || '%'`;
}

/**
 * A text expression contains every word typed, in any order, ignoring case and accents
 * ("Martinez" finds "Martínez", "martillo carpintero" finds "Martillo de carpintero", round 2
 * P01): app.search_text from the core_search migration on both sides, one LIKE per word, so a
 * trigram index on the expression still serves it. No words: the text as typed.
 */
export function textSearchMatch(expr: Fragment, text: string): Fragment {
  const words = searchWords(text);
  if (words.length <= 1) return containsText(expr, words[0] ?? text);
  return sql`(${join(
    words.map((word) => containsText(expr, word)),
    " and ",
  )})`;
}

/**
 * The free-text search condition over searchable fields (case- and accent-insensitive): every
 * word typed is in one of the fields ("ana 600" finds Ana by her phone). Text that reads as a
 * phone number is matched as a whole, also by its digits, so "600 000 101" never matches a
 * contact holding "600" and "101" in different places.
 */
export function searchCondition(fields: readonly ResolvedField[], text: string): Fragment {
  const digits = phoneDigits(text);
  const values = fields.map((field) =>
    // A list (tags) is searched in its JSON text form: the items with their quotes.
    fieldTypes[field.type].family === "list"
      ? { field, value: sql`(${valueExpression(field)})::text` }
      : { field, value: valueExpression(field) },
  );
  const anyField = (word: string) =>
    sql`(${join(
      values.map(({ value }) => containsText(value, word)),
      " or ",
      sql`false`,
    )})`;
  if (digits === null) {
    const words = searchWords(text);
    if (words.length <= 1) return anyField(words[0] ?? text);
    return sql`(${join(words.map(anyField), " and ")})`;
  }
  const conditions: Fragment[] = [];
  for (const { field, value } of values) {
    conditions.push(containsText(value, text.trim()));
    if (field.type === "phone" || field.type === "tags") {
      conditions.push(sql`app.search_digits(${value}) like '%' || ${digits}::text || '%'`);
    }
  }
  return sql`(${join(conditions, " or ", sql`false`)})`;
}

// --- Output: display, CSV, JSON Schema --------------------------------------------------------

function optionLabel(field: ResolvedField, value: string, context: FormatContext): string {
  const option = options(field).find((candidate) => candidate.value === value);
  return option ? context.label(option.label) : value;
}

/** A value as people read it in the active locale (4.4). Empty values give "". */
export function formatValue(field: ResolvedField, value: unknown, context: FormatContext): string {
  if (value === null || value === undefined) return "";
  const { formatters } = context;
  switch (field.type) {
    case "money":
      return typeof value === "number" ? formatters.money(value, field.currency ?? "EUR") : "";
    case "number":
      return typeof value === "number"
        ? formatters.number(value, { maximumFractionDigits: field.scale ?? 2 })
        : "";
    case "percent":
      return typeof value === "number" ? formatters.percent(value / 100, field.scale ?? 2) : "";
    case "date":
      // Noon UTC: the same calendar day in every European time zone.
      return typeof value === "string" ? formatters.date(`${value}T12:00:00Z`) : "";
    case "datetime":
      return typeof value === "string" ? formatters.dateTime(value) : "";
    case "boolean":
      return value === true ? context.yes : context.no;
    case "choice":
      return optionLabel(field, String(value), context);
    case "multichoice":
      return Array.isArray(value)
        ? value.map((v) => optionLabel(field, String(v), context)).join(", ")
        : "";
    case "tags":
      return Array.isArray(value) ? value.join(", ") : "";
    case "relation":
      return context.relationTitles?.get(String(value)) ?? "";
    case "text":
      // A reference shows the record's title, never its id (nothing when it cannot be read).
      if (field.reference) return context.relationTitles?.get(String(value)) ?? "";
      return String(value);
    default:
      return String(value);
  }
}

/**
 * The CSV text of a value: plain numbers (no grouping, the format's decimal mark), ISO days,
 * instants as local wall time, labels for choices.
 */
export function csvValue(
  field: ResolvedField,
  value: unknown,
  context: FormatContext,
  format: CsvFormat = defaultCsvFormat,
): string {
  if (value === null || value === undefined) return "";
  switch (field.type) {
    case "money":
      return typeof value === "number" ? csvNumber((value / 100).toFixed(2), format) : "";
    case "number":
    case "percent":
      return typeof value === "number" ? csvNumber(String(value), format) : "";
    case "date":
      return String(value);
    case "datetime":
      return typeof value === "string" ? csvDateTime(value, format) : String(value);
    case "multichoice":
    case "tags":
      return Array.isArray(value)
        ? value
            .map((v) =>
              field.type === "tags" ? String(v) : optionLabel(field, String(v), context),
            )
            .join(", ")
        : "";
    default:
      return formatValue(field, value, context);
  }
}

/** The JSON Schema of a field's value (OpenAPI and MCP build on it, stages 7 and 8). */
export function jsonSchema(field: ResolvedField): JsonSchema {
  const schema = valueSchema(field);
  return field.defaultValue === undefined || field.defaultValue === null
    ? schema
    : { ...schema, default: field.defaultValue };
}

function valueSchema(field: ResolvedField): JsonSchema {
  const nullable = (schema: Record<string, unknown>): JsonSchema =>
    field.required ? schema : { ...schema, type: [schema.type, "null"] };
  switch (field.type) {
    case "text":
    case "longtext":
    case "email":
    case "phone": {
      const schema: Record<string, unknown> = { type: "string" };
      if (field.max !== undefined) schema.maxLength = field.max;
      if (field.min !== undefined) schema.minLength = field.min;
      if (field.type === "email") schema.format = "email";
      if (field.type === "longtext") schema.contentMediaType = "text/plain";
      return nullable(schema);
    }
    case "number":
    case "percent":
      return nullable({
        type: "number",
        multipleOf: 10 ** -(field.scale ?? 2),
        ...(field.min !== undefined ? { minimum: field.min } : {}),
        ...(field.max !== undefined ? { maximum: field.max } : {}),
      });
    case "money":
      return nullable({
        type: "integer",
        "x-unit": "cents",
        "x-currency": field.currency ?? "EUR",
        ...(field.min !== undefined ? { minimum: field.min } : {}),
        ...(field.max !== undefined ? { maximum: field.max } : {}),
      });
    case "date":
      return nullable({ type: "string", format: "date" });
    case "datetime":
      return nullable({ type: "string", format: "date-time" });
    case "boolean":
      return { type: "boolean" };
    case "choice":
      return nullable({ type: "string", enum: field.options.map((option) => option.value) });
    case "multichoice":
      return {
        type: "array",
        uniqueItems: true,
        items: { type: "string", enum: field.options.map((option) => option.value) },
      };
    case "relation":
      return nullable({ type: "string", format: "uuid", "x-relation": field.target });
    case "tags":
      return {
        type: "array",
        uniqueItems: true,
        maxItems: field.maxItems ?? 20,
        items: { type: "string", minLength: 1, maxLength: 40 },
      };
  }
}
