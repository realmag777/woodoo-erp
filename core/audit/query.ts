// The audit log query (DIRECTRICES 3.4, 5.4, 14.2): search, filters, sort and page of the audit
// page, from the same URL form as every list (`?q=&f[field][op]=value&sort=&dir=&page=&size=`,
// core/data/query.ts) into a validated object, and from that object into SQL. Filter and sort
// keys come only from the whitelists below; every value is a bound parameter; the SQL text is
// written here, in code. Strict mode (API callers, CSV) refuses anything unknown or malformed;
// lenient mode (a URL a person may have edited) drops the bad part and keeps the rest.
import { z } from "zod";

import { DataError } from "../data/errors";
import { SEARCH_MAX_LENGTH, type FilterInput, type ListQueryInput } from "../data/query";
import { dayStartIso, nextCalendarDate, splitCalendarDate } from "../fields/dates";
import { escapeLike, join, sql, type Fragment } from "../fields/sql";
import { searchWords } from "../fields/relation-choices";

export const actorTypes = ["human", "agent", "integration", "system"] as const;
export type ActorType = (typeof actorTypes)[number];

export const auditActions = ["insert", "update", "delete"] as const;
export type AuditAction = (typeof auditActions)[number];

/** Filters of the audit page and the operators each takes. Nothing else is accepted. */
export const auditFilters = {
  user: ["in"],
  subject: ["in"],
  actor: ["in"],
  kind: ["in"],
  operation: ["eq"],
  time: ["gte", "lte"],
} as const satisfies Record<string, readonly string[]>;
export type AuditFilterKey = keyof typeof auditFilters;

/** The only sort: by time (newest first by default), the entry id breaking ties. */
export const AUDIT_SORT = "time";
export const AUDIT_PAGE_SIZES = [25, 50, 100] as const;
/** Values one list filter may hold. */
export const AUDIT_FILTER_VALUES = 50;
/** The date range filter accepts days in this span. */
export const AUDIT_FIRST_DAY = "2000-01-01";
export const AUDIT_LAST_DAY = "2099-12-31";

const MAX_PAGE = 1_000_000;

const uuid = z.uuid();
const subjectPattern = /^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/;
const kindPattern = /^[a-z][a-z0-9_]{0,63}$/;

/** A filter as the URL had it, kept for chips and links. */
export interface AuditFilterApplied {
  readonly field: AuditFilterKey;
  readonly operator: string;
  readonly raw: readonly string[];
}

export interface AuditQuery {
  readonly q: string;
  readonly users: readonly string[];
  readonly subjects: readonly string[];
  readonly actors: readonly ActorType[];
  readonly kinds: readonly string[];
  readonly operation: string | null;
  /** First and last day (YYYY-MM-DD, company time zone), both included. */
  readonly from: string | null;
  readonly to: string | null;
  readonly direction: "asc" | "desc";
  readonly page: number;
  readonly pageSize: number;
  readonly filters: readonly AuditFilterApplied[];
}

function isAuditFilter(field: string): field is AuditFilterKey {
  return Object.prototype.hasOwnProperty.call(auditFilters, field);
}

function inRange(day: string): boolean {
  return day >= AUDIT_FIRST_DAY && day <= AUDIT_LAST_DAY;
}

/** The values of one filter, checked; null when any is not acceptable. */
function checkValues(field: AuditFilterKey, values: readonly string[]): string[] | null {
  const cleaned = [...new Set(values.map((value) => value.trim()).filter((value) => value !== ""))];
  if (cleaned.length === 0 || cleaned.length > AUDIT_FILTER_VALUES) return null;
  const ok = (test: (value: string) => boolean) => (cleaned.every(test) ? cleaned : null);
  switch (field) {
    case "user":
      return ok((value) => uuid.safeParse(value).success);
    case "subject":
      return ok((value) => value.length <= 64 && subjectPattern.test(value));
    case "actor":
      return ok((value) => (actorTypes as readonly string[]).includes(value));
    case "kind":
      return ok((value) => kindPattern.test(value));
    case "operation":
      return cleaned.length === 1 ? ok((value) => uuid.safeParse(value).success) : null;
    case "time":
      return cleaned.length === 1
        ? ok((value) => splitCalendarDate(value) !== null && inRange(value))
        : null;
  }
}

/**
 * Validates an audit query (the URL form of core/data/query.ts). Strict mode throws DataError
 * `invalid_query` on any unknown filter or operator, unreadable value, a range whose start is
 * after its end, an unknown sort or page size; lenient mode drops what is wrong.
 */
export function resolveAuditQuery(
  input: ListQueryInput,
  mode: "strict" | "lenient" = "strict",
): AuditQuery {
  const refuse = (problem: string): void => {
    if (mode === "strict") throw new DataError("invalid_query", { subject: "audit", problem });
  };

  const rawQ = typeof input.q === "string" ? input.q : "";
  if (rawQ.length > SEARCH_MAX_LENGTH) refuse("search too long");
  const q = rawQ.slice(0, SEARCH_MAX_LENGTH).trim();

  const filters: AuditFilterApplied[] = [];
  const picked = new Map<string, string[]>();
  const given: readonly FilterInput[] = Array.isArray(input.filters) ? input.filters : [];
  if (given.length > Object.keys(auditFilters).length + 1) refuse("too many filters");
  for (const filter of given) {
    const field = String(filter.field);
    if (!isAuditFilter(field)) {
      refuse(`unknown filter "${field}"`);
      continue;
    }
    const operators: readonly string[] = auditFilters[field];
    if (!operators.includes(filter.operator)) {
      refuse(`operator "${filter.operator}" on "${field}"`);
      continue;
    }
    const values = checkValues(field, Array.isArray(filter.values) ? filter.values : []);
    if (!values) {
      refuse(`invalid value of "${field}"`);
      continue;
    }
    const key = `${field}:${filter.operator}`;
    if (picked.has(key)) {
      refuse(`filter "${key}" given twice`);
      continue;
    }
    picked.set(key, values);
    filters.push({ field, operator: filter.operator, raw: values });
  }

  let from = picked.get("time:gte")?.[0] ?? null;
  let to = picked.get("time:lte")?.[0] ?? null;
  if (from && to && from > to) {
    refuse("the range starts after it ends");
    from = null;
    to = null;
  }
  const kept = filters.filter(
    (filter) =>
      filter.field !== "time" || (filter.operator === "gte" ? from !== null : to !== null),
  );

  let direction: "asc" | "desc" = "desc";
  if (input.sort) {
    if (input.sort.field !== AUDIT_SORT) refuse(`cannot sort by "${input.sort.field}"`);
    else direction = input.sort.direction === "asc" ? "asc" : "desc";
  }

  let page = 1;
  if (input.page !== undefined) {
    if (Number.isInteger(input.page) && input.page >= 1 && input.page <= MAX_PAGE) {
      page = input.page;
    } else {
      refuse("page");
      if (Number.isInteger(input.page) && input.page > MAX_PAGE) page = MAX_PAGE;
    }
  }
  let pageSize: number = AUDIT_PAGE_SIZES[0];
  if (input.pageSize !== undefined) {
    if ((AUDIT_PAGE_SIZES as readonly number[]).includes(input.pageSize)) {
      pageSize = input.pageSize;
    } else {
      refuse("page size");
    }
  }

  return {
    q,
    users: picked.get("user:in") ?? [],
    subjects: picked.get("subject:in") ?? [],
    actors: (picked.get("actor:in") ?? []) as ActorType[],
    kinds: picked.get("kind:in") ?? [],
    operation: picked.get("operation:eq")?.[0] ?? null,
    from,
    to,
    direction,
    page,
    pageSize,
    filters: kept,
  };
}

// --- SQL ----------------------------------------------------------------------------------------

/** What the query needs to know besides the request: the zone of the day range, title columns. */
export interface AuditSqlContext {
  /** The company time zone: a day starts and ends there. */
  readonly timeZone: string;
  /** Per subject, the column that names a record in its audit values (the model's title). */
  readonly titleColumns: Readonly<Record<string, string>>;
}

/** A list parameter: JSON text unpacked in SQL, never spliced (as core/fields/registry). */
function textArray(values: readonly string[]): Fragment {
  return sql`array(select jsonb_array_elements_text(${JSON.stringify(values)}::text::jsonb))`;
}

/** The record's name from its own audit values: after (or before, for a delete). */
function titleExpression(context: AuditSqlContext): Fragment {
  return sql`(coalesce(a.after, a.before) ->> (${JSON.stringify(context.titleColumns)}::text::jsonb ->> a.subject))`;
}

/** The WHERE conditions of a query (always at least `true`). */
export function auditConditions(query: AuditQuery, context: AuditSqlContext): Fragment {
  const conditions: Fragment[] = [];
  // Case- and accent-insensitive, like every search (app.search_text, core_search migration),
  // and every word typed in one of the places, in any order (round 2, P01).
  for (const word of searchWords(query.q)) {
    const like = sql`'%' || app.search_text(${escapeLike(word)}::text) || '%'`;
    conditions.push(sql`(a.subject ilike ${like}
      or app.search_text(a.key_name) like ${like}
      or a.record_id::text ilike ${like}
      or app.search_text(${titleExpression(context)}) like ${like}
      or a.user_id in (select p.user_id from app.audit_people() p
        where app.search_text(p.display_name) like ${like}))`);
  }
  if (query.users.length > 0) {
    conditions.push(sql`a.user_id = any(${textArray(query.users)}::uuid[])`);
  }
  if (query.subjects.length > 0) {
    conditions.push(sql`a.subject = any(${textArray(query.subjects)})`);
  }
  if (query.actors.length > 0) {
    conditions.push(sql`a.actor_type = any(${textArray(query.actors)})`);
  }
  if (query.kinds.length > 0) {
    conditions.push(sql`o.kind = any(${textArray(query.kinds)})`);
  }
  if (query.operation) {
    conditions.push(sql`a.operation_id = ${query.operation}::uuid`);
  }
  const start = query.from ? dayStartIso(query.from, context.timeZone) : null;
  const next = query.to ? nextCalendarDate(query.to) : null;
  const end = next ? dayStartIso(next, context.timeZone) : null;
  if (start) conditions.push(sql`a.created_at >= ${start}::timestamptz`);
  if (end) conditions.push(sql`a.created_at < ${end}::timestamptz`);
  return join(conditions, " and ", sql`true`);
}

const fromAudit = sql`from app.core_audit_log a
  left join app.core_operations o on o.id = a.operation_id`;

/** Columns of a list row (no before/after values: the drawer reads one entry). */
function rowColumns(context: AuditSqlContext): Fragment {
  return sql`a.id::text as id, a.created_at, a.subject, a.record_id::text as record_id, a.action,
    a.actor_type, a.user_id::text as user_id, a.key_name, a.operation_id::text as operation_id,
    a.changed_fields, o.kind, o.summary, o.status, (o.undone_by is not null) as undone,
    ${titleExpression(context)} as title`;
}

function order(query: AuditQuery): Fragment {
  return query.direction === "asc"
    ? sql`order by a.created_at asc, a.id asc`
    : sql`order by a.created_at desc, a.id desc`;
}

/** The number of entries the query matches (as the actor: RLS decides). */
export function auditCountSql(query: AuditQuery, context: AuditSqlContext): Fragment {
  return sql`select count(*)::int as total ${fromAudit} where ${auditConditions(query, context)}`;
}

/** One page of entries, `offset` rows in (the CSV export walks pages of its own size). */
export function auditPageSql(
  query: AuditQuery,
  context: AuditSqlContext,
  limit: number = query.pageSize,
  offset: number = (query.page - 1) * query.pageSize,
): Fragment {
  return sql`select ${rowColumns(context)} ${fromAudit}
    where ${auditConditions(query, context)} ${order(query)}
    limit ${limit}::int offset ${offset}::bigint`;
}

/** One entry with its values and its operation (the drawer), or nothing when not visible. */
export function auditEntrySql(id: string, context: AuditSqlContext): Fragment {
  return sql`select ${rowColumns(context)}, a.before, a.after, a.key_id::text as key_id,
    o.user_id::text as operation_user_id, o.key_id::text as operation_key_id
    ${fromAudit} where a.id = ${id}::bigint`;
}

const entryIdPattern = /^[1-9]\d{0,17}$/;

/** An entry id from a URL: a positive bigint written in digits, or null. */
export function parseEntryId(value: unknown): string | null {
  return typeof value === "string" && entryIdPattern.test(value) ? value : null;
}
