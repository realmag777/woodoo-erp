// The list query (DIRECTRICES 5.4, docs/design.md 11.2): free-text search, filters, sort and
// page, as URL search params and as the validated object the data service runs. Field keys and
// operators are checked against the effective schema: an unknown field, an operator the type
// does not offer or an unreadable value is refused (strict) or dropped (lenient, for URLs a
// person may have edited by hand).
import { z } from "zod";

import { fieldTypes, parseFilterValue, type FilterValue } from "../fields/registry";
import { filterOperators, type FilterOperator } from "../fields/types";
import { MAX_PAGE_SIZE } from "../models/registry";
import type { ModelSchema } from "../models/resolver";
import type { SortDirection } from "../models/types";

import { DataError } from "./errors";

export const SEARCH_MAX_LENGTH = 200;
export const MAX_FILTERS = 20;

export interface FilterInput {
  readonly field: string;
  readonly operator: FilterOperator;
  /** Raw values from the URL (one or several). */
  readonly values: readonly string[];
}

export interface ListQueryInput {
  readonly q?: string;
  readonly filters?: readonly FilterInput[];
  readonly sort?: { readonly field: string; readonly direction: SortDirection } | null;
  readonly page?: number;
  readonly pageSize?: number;
}

export interface AppliedFilter {
  readonly field: string;
  readonly operator: FilterOperator;
  readonly value: FilterValue;
  readonly raw: readonly string[];
}

/** A validated list query against one schema. */
export interface ListQuery {
  readonly q: string;
  readonly filters: readonly AppliedFilter[];
  readonly sort: { readonly field: string; readonly direction: SortDirection } | null;
  readonly page: number;
  readonly pageSize: number;
}

const MAX_PAGE = 1_000_000;

const qSchema = z.string().max(SEARCH_MAX_LENGTH);
const filterSchema = z.strictObject({
  field: z.string().max(64),
  operator: z.enum(filterOperators),
  values: z.array(z.string().max(SEARCH_MAX_LENGTH)).max(50),
});
const sortSchema = z.strictObject({
  field: z.string().max(64),
  direction: z.enum(["asc", "desc"]),
});
const pageSchema = z.number().int().min(1).max(MAX_PAGE);
const pageSizeSchema = z.number().int().min(1);

const inputSchema = z.strictObject({
  q: qSchema.optional(),
  filters: z.array(filterSchema).max(MAX_FILTERS).optional(),
  sort: sortSchema.nullable().optional(),
  page: pageSchema.optional(),
  pageSize: pageSizeSchema.optional(),
});

type ParsedInput = z.infer<typeof inputSchema>;

function valid<T>(schema: z.ZodType<T>, value: unknown): T | undefined {
  const result = schema.safeParse(value);
  return result.success ? result.data : undefined;
}

/**
 * Lenient mode: each part on its own. An invalid part is dropped (a filter, the sort) or
 * repaired (the page: 1, or the maximum when too large; the search: cut to its maximum), and
 * every valid part is kept — one bad parameter in a URL never throws the search away.
 */
function repairInput(input: ListQueryInput): ParsedInput {
  const raw = input as Record<string, unknown>;
  const q = typeof raw.q === "string" ? raw.q.slice(0, SEARCH_MAX_LENGTH) : undefined;
  const filters = (Array.isArray(raw.filters) ? raw.filters : [])
    .map((filter) => valid(filterSchema, filter))
    .filter((filter): filter is z.infer<typeof filterSchema> => filter !== undefined)
    .slice(0, MAX_FILTERS);
  const page =
    typeof raw.page === "number" && Number.isInteger(raw.page) && raw.page > MAX_PAGE
      ? MAX_PAGE
      : valid(pageSchema, raw.page);
  return {
    q,
    filters,
    sort: valid(sortSchema, raw.sort) ?? null,
    page,
    pageSize: valid(pageSizeSchema, raw.pageSize),
  };
}

/**
 * Validates a list query against the schema. Strict mode throws DataError `invalid_query`;
 * lenient mode drops or repairs only the invalid parts (unknown fields, bad values, page sizes
 * not offered, a bad page) and keeps the rest.
 */
export function resolveListQuery(
  schema: ModelSchema,
  input: ListQueryInput,
  mode: "strict" | "lenient" = "strict",
): ListQuery {
  const refuse = (problem: string): null => {
    if (mode === "strict")
      throw new DataError("invalid_query", { subject: schema.subject, problem });
    return null;
  };
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success && mode === "strict") {
    throw new DataError("invalid_query", {
      subject: schema.subject,
      problem: parsed.error.issues.map((issue) => issue.path.join(".")).join(", "),
    });
  }
  const data = parsed.success ? parsed.data : repairInput(input);
  const filterable = new Set(schema.filters.map((field) => field.key));

  const filters: AppliedFilter[] = [];
  for (const filter of data.filters ?? []) {
    const field = schema.field(filter.field);
    if (!field || !filterable.has(filter.field)) {
      refuse(`unknown filter field "${filter.field}"`);
      continue;
    }
    const value = parseFilterValue(field, filter.operator, filter.values);
    if (!value.ok) {
      refuse(`invalid filter ${filter.field} ${filter.operator}`);
      continue;
    }
    filters.push({
      field: field.key,
      operator: filter.operator,
      value: value.value,
      raw: filter.values,
    });
  }

  let sort = data.sort ?? null;
  if (sort) {
    const field = schema.field(sort.field);
    if (!field || !fieldTypes[field.type].sortable) sort = refuse(`cannot sort by "${sort.field}"`);
  }

  let pageSize = data.pageSize ?? (schema.list.pageSizes[0] as number);
  if (pageSize > MAX_PAGE_SIZE) pageSize = refuse("page size above the maximum") ?? MAX_PAGE_SIZE;
  if (mode === "lenient" && !schema.list.pageSizes.includes(pageSize)) {
    pageSize = schema.list.pageSizes[0] as number;
  }

  return {
    q: (data.q ?? "").trim(),
    filters,
    sort,
    page: data.page ?? 1,
    pageSize,
  };
}

/**
 * The query with its page moved back to the last page that has rows (page 1 when there are
 * none): a hand-edited page=999 shows the end of the list, not an empty page.
 */
export function clampPage<Q extends Pick<ListQuery, "page" | "pageSize">>(
  query: Q,
  total: number,
): Q {
  const last = Math.max(1, Math.ceil(total / query.pageSize));
  return query.page > last ? { ...query, page: last } : query;
}

/** First and last row numbers of a page of `rowCount` rows (0 and 0 for an empty page). */
export function pageRange(
  query: Pick<ListQuery, "page" | "pageSize">,
  rowCount: number,
): { first: number; last: number } {
  if (rowCount === 0) return { first: 0, last: 0 };
  const first = (query.page - 1) * query.pageSize + 1;
  return { first, last: first + rowCount - 1 };
}

// --- URL form (docs/design.md 11.2: ?q=&sort=&dir=&page=&size=&f[field][op]=value) ---------------

const filterParam = /^f\[([a-z][a-z0-9_]{0,39})\]\[([a-z_]{1,12})\]$/;

/** Reads list params from URL search params (any shape; validated later). */
export function listInputFromSearchParams(params: URLSearchParams): ListQueryInput {
  const filters = new Map<string, FilterInput>();
  for (const [name, value] of params) {
    const match = filterParam.exec(name);
    if (!match) continue;
    const [, field, operator] = match as unknown as [string, string, string];
    if (!(filterOperators as readonly string[]).includes(operator)) continue;
    const key = `${field}:${operator}`;
    const existing = filters.get(key);
    filters.set(key, {
      field,
      operator: operator as FilterOperator,
      values: [...(existing?.values ?? []), value],
    });
  }
  const number = (name: string) => {
    const text = params.get(name);
    if (text === null || !/^\d{1,7}$/.test(text)) return undefined;
    return Number(text);
  };
  const sortField = params.get("sort");
  const direction = params.get("dir") === "desc" ? "desc" : "asc";
  return {
    q: params.get("q")?.slice(0, SEARCH_MAX_LENGTH) ?? undefined,
    filters: [...filters.values()].slice(0, MAX_FILTERS),
    sort: sortField ? { field: sortField.slice(0, 64), direction } : null,
    page: number("page"),
    pageSize: number("size"),
  };
}

/** The URL search params of a list query (the inverse of listInputFromSearchParams). */
export function searchParamsOf(query: {
  readonly q?: string;
  readonly filters?: readonly {
    readonly field: string;
    readonly operator: string;
    readonly raw: readonly string[];
  }[];
  readonly sort?: { readonly field: string; readonly direction: SortDirection } | null;
  readonly page?: number;
  readonly pageSize?: number;
}): URLSearchParams {
  const params = new URLSearchParams();
  if (query.q) params.set("q", query.q);
  for (const filter of query.filters ?? []) {
    for (const value of filter.raw) params.append(`f[${filter.field}][${filter.operator}]`, value);
  }
  if (query.sort) {
    params.set("sort", query.sort.field);
    params.set("dir", query.sort.direction);
  }
  if (query.page && query.page > 1) params.set("page", String(query.page));
  if (query.pageSize) params.set("size", String(query.pageSize));
  return params;
}
