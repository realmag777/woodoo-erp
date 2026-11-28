// The list query of a REST collection (DIRECTRICES 10.2, 5.4): `q`, filters as
// `filter[field][op]=value` (repeat the parameter for a list operator; `filter[field]=value` is
// the field type's plain match: `eq`, or `in` / `any` for choices, relations and tags),
// `sort=field` or `sort=-field` (one field), `page` and `per_page` (≤ 100), answered with a
// RFC 8288 `Link` header. Pure: the data service checks fields, operators and values against the
// actor's schema afterwards (strict).
import type { FilterInput, ListQueryInput } from "../data/query";
import { filterOperators, valuelessOperators, type FilterOperator } from "../fields/types";

import { RestError } from "./errors";

export const PER_PAGE_DEFAULT = 25;
export const PER_PAGE_MAX = 100;
const MAX_FILTERS = 20;

const filterParam = /^filter\[([a-z][a-z0-9_]{0,39})\](?:\[([a-z_]{1,12})\])?$/;
const known = new Set(["q", "sort", "page", "per_page"]);

function invalid(field: string, message: string): RestError {
  return new RestError("validation_failed", undefined, [{ field, message }]);
}

function positive(params: URLSearchParams, name: string, fallback: number, max: number): number {
  const text = params.get(name);
  if (text === null) return fallback;
  if (!/^\d{1,7}$/.test(text) || Number(text) < 1) {
    throw invalid(name, "must be a whole number from 1");
  }
  const value = Number(text);
  if (value > max) throw invalid(name, `must be at most ${max}`);
  return value;
}

/**
 * The list input of the query string; RestError `validation_failed` on a malformed parameter.
 * `plain(field)` is the operator of `filter[field]=value` (default `eq`).
 */
export function listInputOf(
  params: URLSearchParams,
  plain: (field: string) => FilterOperator = () => "eq",
): ListQueryInput & {
  page: number;
  pageSize: number;
} {
  const filters = new Map<string, FilterInput>();
  for (const [name, value] of params) {
    if (known.has(name)) continue;
    const match = filterParam.exec(name);
    if (!match) throw invalid(name, "unknown parameter");
    const field = match[1] as string;
    const operator = (match[2] ?? plain(field)) as FilterOperator;
    if (!(filterOperators as readonly string[]).includes(operator)) {
      throw invalid(name, `unknown operator; use one of ${filterOperators.join(", ")}`);
    }
    const key = `${field}:${operator}`;
    const values = valuelessOperators.includes(operator) ? [] : [value];
    filters.set(key, {
      field,
      operator,
      values: [...(filters.get(key)?.values ?? []), ...values],
    });
  }
  if (filters.size > MAX_FILTERS) throw invalid("filter", `at most ${MAX_FILTERS} filters`);
  const sortText = params.get("sort");
  let sort: ListQueryInput["sort"] = null;
  if (sortText !== null) {
    const match = /^(-?)([a-z][a-z0-9_]{0,39})$/.exec(sortText);
    if (!match) throw invalid("sort", "one field, `-field` for descending");
    sort = { field: match[2] as string, direction: match[1] ? "desc" : "asc" };
  }
  const q = params.get("q");
  if (q !== null && q.length > 200) throw invalid("q", "at most 200 characters");
  return {
    ...(q ? { q } : {}),
    filters: [...filters.values()],
    sort,
    page: positive(params, "page", 1, 1_000_000),
    pageSize: positive(params, "per_page", PER_PAGE_DEFAULT, PER_PAGE_MAX),
  };
}

/** The `Link` header of a page: first, prev, next, last (RFC 8288). */
export function linkHeader(url: URL, page: number, perPage: number, total: number): string {
  const last = Math.max(1, Math.ceil(total / perPage));
  const at = (target: number) => {
    const next = new URL(url);
    next.searchParams.set("page", String(target));
    next.searchParams.set("per_page", String(perPage));
    return `<${next.pathname}${next.search}>`;
  };
  const links = [`${at(1)}; rel="first"`];
  if (page > 1) links.push(`${at(Math.min(page - 1, last))}; rel="prev"`);
  if (page < last) links.push(`${at(page + 1)}; rel="next"`);
  links.push(`${at(last)}; rel="last"`);
  return links.join(", ");
}
