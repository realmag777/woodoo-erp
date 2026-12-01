// The generic data service (DIRECTRICES 1.6, 2.7, 5.4): list, get and CSV export of any model,
// read through the schema resolver and run as the actor under RLS. Writes are not here: they go
// through the record service and the change-set engine (1.9).
import "server-only";

import { withActor, type Actor, type Tx } from "../db";
import { CSV_BOM, csvLine, defaultCsvFormat, type CsvFormat } from "../fields/csv";
import {
  csvValue,
  filterCondition,
  fieldTypes,
  fromDb,
  searchCondition,
  selectExpression,
  sortExpression,
  TABLE_ALIAS,
  textSearchMatch,
  type FormatContext,
} from "../fields/registry";
import { foldText } from "../fields/relation-choices";
import { Fragment, ident, join, sql } from "../fields/sql";
import type { ResolvedField } from "../fields/types";
import { versionExpression } from "../models/adapter";
import { runQuery } from "../models/query";
import { idColumnOf, MAX_PAGE_SIZE, type ModelRegistry } from "../models/registry";
import type { ModelSchema, SchemaResolver } from "../models/resolver";
import { requirePermission } from "../permissions/can";

import {
  clampPage,
  resolveListQuery,
  SEARCH_MAX_LENGTH,
  type ListQuery,
  type ListQueryInput,
} from "./query";

/** Rows per CSV export (docs/design.md 11.2: the current filter, all pages, up to this). */
export const CSV_MAX_ROWS = 50_000;
const CSV_BATCH = 500;
const ID = "__id";
const CUSTOM = "__custom";
const VERSION = "__version";
const IMAGE_PREFIX = "__image_";

export interface RecordRow {
  readonly id: string;
  /** Values by field key, in canonical form (fields/registry fromDb). */
  readonly values: Readonly<Record<string, unknown>>;
  readonly title: string;
  /**
   * The record's version (`updated_at` in microseconds): what a form or a board carries back
   * with a save, for the stale-write check (`SaveInput.expectedVersion`).
   */
  readonly version: string;
  /** Object names of the model's image data columns (`ModelSchema.images`), by column. */
  readonly images: Readonly<Record<string, string | null>>;
}

export interface ListResult {
  readonly schema: ModelSchema;
  readonly query: ListQuery;
  readonly rows: readonly RecordRow[];
  readonly total: number;
  /** Titles of related records by id, for relation fields (read under RLS). */
  readonly relationTitles: ReadonlyMap<string, string>;
}

export interface GetResult {
  readonly schema: ModelSchema;
  readonly record: RecordRow;
  readonly relationTitles: ReadonlyMap<string, string>;
}

/** A record a relation field may point at, for a form's select or a list filter. */
export interface RelationOption {
  readonly value: string;
  readonly label: string;
  /** The record its `narrowBy` relation points at (the deal's contact): what the form narrows by. */
  readonly group?: string;
}

/** Most options a relation field offers (larger ones are searched on the server, C12). */
export const RELATION_OPTIONS_MAX = 200;

/** The core model of people: relations to it read names through app.subject_people. */
const PEOPLE_SUBJECT = "core.user";

/** A record found by title search (the command palette). */
export interface TitleMatch {
  readonly id: string;
  readonly title: string;
}

export interface CsvExport {
  /** Format context in the active locale (labels, yes/no, formatters). */
  readonly context: FormatContext;
  /** Separator, decimal mark and time zone (the person's language); comma and dot by default. */
  readonly format?: CsvFormat;
  /** Receives the file in chunks (header first). */
  readonly write: (chunk: string) => void | Promise<void>;
}

export interface DataService {
  list(
    actor: Actor,
    subject: string,
    input: ListQueryInput,
    mode?: "strict" | "lenient",
  ): Promise<ListResult>;
  /**
   * A window of the list (the current search, filters and sort) from `offset`, at most `limit`
   * (up to MAX_PAGE_SIZE) rows, with the total: what a virtualised grid loads as it scrolls,
   * whatever page sizes the list offers.
   */
  window(
    actor: Actor,
    subject: string,
    input: ListQueryInput,
    offset: number,
    limit: number,
  ): Promise<ListResult>;
  /** One record the actor can read, or null (not found, not visible or soft-deleted). */
  get(actor: Actor, subject: string, id: string): Promise<GetResult | null>;
  /**
   * Up to `limit` records whose search fields contain `text`, as id and title, ordered by title
   * (the command palette). Read permission is required; RLS decides the rows.
   */
  searchTitles(actor: Actor, subject: string, text: string, limit: number): Promise<TitleMatch[]>;
  /**
   * What each relation field of the model may point at, by field key, for those the actor may
   * read: active records of the target (filtered by the field's `where`), up to
   * RELATION_OPTIONS_MAX, ordered by title, under RLS. A relation to people (`core.user`)
   * offers the active people whose role reads this model (app.subject_people), since only the
   * admin reads profiles.
   */
  relationOptions(actor: Actor, subject: string): Promise<Map<string, RelationOption[]>>;
  /**
   * The options of one writable relation field of `subject` whose title contains `text`
   * (accents and case aside), as relationOptions offers them: a picker's search when the field
   * has more options than a form loads (RELATION_OPTIONS_MAX).
   */
  relationSearch(
    actor: Actor,
    subject: string,
    fieldKey: string,
    text: string,
  ): Promise<RelationOption[]>;
  /**
   * Titles of the records that stored rows point at through the model's relation fields, read
   * as the actor under RLS (history: audit entries, timeline, undo previews show names, not
   * ids). `rows` are as the database stores them: by column, custom fields under `custom`.
   * Nothing (an empty map) when the actor may not read the model.
   */
  storedRelationTitles(
    actor: Actor,
    subject: string,
    rows: readonly (Readonly<Record<string, unknown>> | null | undefined)[],
  ): Promise<Map<string, string>>;
  /**
   * The records a bulk change selects (DIRECTRICES 13.1), read as the actor in one query: those
   * matching `query` (search and filters, "all matching the filter"), and/or those with `ids` (a
   * selection by hand), in the list's order. At most `max`; `more` says whether others match.
   */
  matching(
    actor: Actor,
    subject: string,
    selection: { readonly query?: ListQueryInput; readonly ids?: readonly string[] },
    max: number,
  ): Promise<MatchResult>;
  /** Streams the current filter and sort as CSV; returns the number of rows written. */
  exportCsv(
    actor: Actor,
    subject: string,
    input: ListQueryInput,
    output: CsvExport,
  ): Promise<number>;
}

export interface MatchResult {
  readonly schema: ModelSchema;
  readonly rows: readonly RecordRow[];
  /** More records match than `max`. */
  readonly more: boolean;
}

export interface DataServiceDeps {
  readonly models: ModelRegistry;
  readonly resolver: SchemaResolver;
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function selectList(schema: ModelSchema): Fragment {
  const columns = schema.fields
    .filter((field) => field.storage.kind !== "custom")
    .map((field) => sql`${selectExpression(field)} as ${ident(field.key)}`);
  return join(
    [
      sql`${ident(TABLE_ALIAS, schema.idColumn)} as ${ident(ID)}`,
      ...columns,
      sql`${ident(TABLE_ALIAS, "custom")} as ${ident(CUSTOM)}`,
      sql`${versionExpression(TABLE_ALIAS)} as ${ident(VERSION)}`,
      ...schema.images.map(
        (column) => sql`${ident(TABLE_ALIAS, column)} as ${ident(IMAGE_PREFIX + column)}`,
      ),
    ],
    ", ",
  );
}

function whereClause(schema: ModelSchema, query: ListQuery): Fragment {
  const conditions: Fragment[] = [];
  if (schema.softDelete) conditions.push(sql`${ident(TABLE_ALIAS, "deleted_at")} is null`);
  if (query.q !== "" && schema.search.length > 0)
    conditions.push(searchCondition(schema.search, query.q));
  for (const filter of query.filters) {
    const field = schema.field(filter.field) as ResolvedField;
    conditions.push(filterCondition(field, filter.operator, filter.value));
  }
  return join(conditions, " and ", sql`true`);
}

function orderBy(schema: ModelSchema, query: ListQuery): Fragment {
  const sort = query.sort ?? schema.list.defaultSort;
  const field = schema.field(sort.field);
  const expression = field ? sortExpression(field) : null;
  const id = sql`${ident(TABLE_ALIAS, schema.idColumn)} asc`;
  if (!expression) return id;
  const direction = sort.direction === "desc" ? sql`desc nulls last` : sql`asc nulls last`;
  // The id breaks ties, so pages never overlap or skip rows.
  return sql`${expression} ${direction}, ${id}`;
}

/**
 * The title search query: the search text and the limit are parameters, identifiers come from
 * the model definition (14.2). Exported for tests.
 */
export function titleSearchQuery(schema: ModelSchema, text: string, limit: number): Fragment {
  const title = schema.field(schema.titleField);
  if (!title) throw new Error(`${schema.subject} has no title field`);
  const conditions: Fragment[] = [searchCondition(schema.search, text)];
  if (schema.softDelete) conditions.push(sql`${ident(TABLE_ALIAS, "deleted_at")} is null`);
  const titleSql = selectExpression(title);
  return sql`select ${ident(TABLE_ALIAS, schema.idColumn)}::text as ${ident(ID)}, ${titleSql} as title
    from ${ident(schema.table)} as ${ident(TABLE_ALIAS)}
    where ${join(conditions, " and ")}
    order by ${titleSql} asc nulls last, ${ident(TABLE_ALIAS, schema.idColumn)} asc
    limit ${limit}::int`;
}

function toRow(schema: ModelSchema, raw: Record<string, unknown>): RecordRow {
  const custom = (raw[CUSTOM] as Record<string, unknown> | null) ?? {};
  const values: Record<string, unknown> = {};
  for (const field of schema.fields) {
    values[field.key] = fromDb(
      field,
      field.storage.kind === "custom" ? custom[field.storage.key] : raw[field.key],
    );
  }
  const title = values[schema.titleField];
  const images = Object.fromEntries(
    schema.images.map((column) => {
      const name = raw[IMAGE_PREFIX + column];
      return [column, typeof name === "string" && name !== "" ? name : null];
    }),
  );
  return {
    id: String(raw[ID]),
    values,
    title: typeof title === "string" ? title : "",
    version: String(raw[VERSION] ?? ""),
    images,
  };
}

export function createDataService({ models, resolver }: DataServiceDeps): DataService {
  async function readableSchema(actor: Actor, subject: string): Promise<ModelSchema> {
    const schema = await resolver.getModelSchema(subject, actor);
    await requirePermission(actor, subject, "read");
    return schema;
  }

  /**
   * Titles of related records, read as the actor: a record they cannot see has no title. Relation
   * fields point at their target; a reference field (`reference`) at the model its row names.
   */
  async function relationTitles(
    tx: Tx,
    schema: ModelSchema,
    rows: readonly Pick<RecordRow, "values">[],
  ): Promise<Map<string, string>> {
    const titles = new Map<string, string>();
    const wanted = new Map<string, Set<string>>();
    const want = (subject: unknown, id: unknown) => {
      if (typeof subject !== "string" || typeof id !== "string" || !uuidPattern.test(id)) return;
      wanted.set(subject, (wanted.get(subject) ?? new Set()).add(id));
    };
    for (const field of schema.fields) {
      for (const row of rows) {
        if (field.type === "relation") want(field.target, row.values[field.key]);
        else if (field.type === "text" && field.reference) {
          want(row.values[field.reference], row.values[field.key]);
        }
      }
    }
    for (const [subject, set] of wanted) {
      const ids = [...set];
      const target = models.get(subject);
      if (!target) continue;
      const titleField = models
        .builtinFields(target.subject)
        .find((f) => f.key === target.titleField);
      if (!titleField) continue;
      const found = await runQuery<{ id: string; title: string | null }>(
        tx,
        sql`select ${ident(TABLE_ALIAS, idColumnOf(target))}::text as id, ${selectExpression(titleField)} as title
          from ${ident(target.table)} as ${ident(TABLE_ALIAS)}
          where ${ident(TABLE_ALIAS, idColumnOf(target))} = any(array(select jsonb_array_elements_text(${JSON.stringify(ids)}::text::jsonb))::uuid[])`,
      );
      for (const row of found) if (row.title) titles.set(row.id, row.title);
      const unnamed = ids.filter((id) => !titles.has(id));
      if (target.subject === PEOPLE_SUBJECT && unnamed.length > 0) {
        for (const person of await subjectPeople(tx, schema.subject, unnamed)) {
          titles.set(person.value, person.label);
        }
      }
    }
    return titles;
  }

  /** Active people whose role reads `subject` (all of them, or those of `ids`). */
  async function subjectPeople(
    tx: Tx,
    subject: string,
    ids: readonly string[] | null,
  ): Promise<RelationOption[]> {
    const rows = await runQuery<{ id: string; title: string }>(
      tx,
      ids === null
        ? sql`select user_id::text as id, display_name as title from app.subject_people(${subject}::text)`
        : sql`select user_id::text as id, display_name as title
            from app.subject_people(${subject}::text,
              array(select jsonb_array_elements_text(${JSON.stringify(ids)}::text::jsonb))::uuid[])`,
    );
    return rows.map((row) => ({ value: row.id, label: row.title }));
  }

  /**
   * The options of one relation field (see DataService.relationOptions), in the target's own
   * order (its list's default sort: pipeline stages by position, C07); `text`: only those whose
   * title contains it, accents and case aside (a picker's search).
   */
  async function optionsOf(
    tx: Tx,
    schema: ModelSchema,
    field: ResolvedField,
    readable: ReadonlySet<string>,
    text?: string,
  ): Promise<RelationOption[]> {
    if (field.type !== "relation") return [];
    if (field.target === PEOPLE_SUBJECT) {
      const people = await subjectPeople(tx, schema.subject, null);
      return text
        ? people.filter((person) => foldText(person.label).includes(foldText(text)))
        : people;
    }
    const target = models.get(field.target);
    if (!target || !readable.has(target.subject)) return [];
    const targetFields = models.builtinFields(target.subject);
    const titleField = targetFields.find((f) => f.key === target.titleField);
    if (!titleField) return [];
    const conditions: Fragment[] = [];
    if (target.softDelete) conditions.push(sql`${ident(TABLE_ALIAS, "deleted_at")} is null`);
    for (const [key, value] of Object.entries(field.where ?? {})) {
      const whereField = targetFields.find((f) => f.key === key);
      if (whereField)
        conditions.push(sql`(${selectExpression(whereField)})::text = ${value}::text`);
    }
    const title = selectExpression(titleField);
    if (text) conditions.push(textSearchMatch(title, text));
    const id = ident(TABLE_ALIAS, idColumnOf(target));
    const sortField = targetFields.find((f) => f.key === target.list.defaultSort.field);
    const sorted = sortField ? sortExpression(sortField) : null;
    const order = sorted
      ? sql`${sorted} ${target.list.defaultSort.direction === "desc" ? sql`desc` : sql`asc`} nulls last, `
      : sql``;
    const groupField = field.narrowBy
      ? targetFields.find((f) => f.key === field.narrowBy?.target && f.type === "relation")
      : undefined;
    const group = groupField ? sql`(${selectExpression(groupField)})::text` : sql`null::text`;
    const rows = await runQuery<{ id: string; title: string | null; grp: string | null }>(
      tx,
      sql`select ${id}::text as id, ${title} as title, ${group} as grp
        from ${ident(target.table)} as ${ident(TABLE_ALIAS)}
        where ${join(conditions, " and ", sql`true`)}
        order by ${order}${title} asc nulls last, ${id} asc
        limit ${RELATION_OPTIONS_MAX}::int`,
    );
    return rows.map((row) => ({
      value: row.id,
      label: row.title ?? "",
      ...(row.grp ? { group: row.grp } : {}),
    }));
  }

  return {
    async list(actor, subject, input, mode = "strict") {
      const schema = await readableSchema(actor, subject);
      const requested = resolveListQuery(schema, input, mode);
      const from = sql`from ${ident(schema.table)} as ${ident(TABLE_ALIAS)} where ${whereClause(schema, requested)}`;
      return withActor(actor, async (tx) => {
        const [count] = await runQuery<{ total: number }>(
          tx,
          sql`select count(*)::int as total ${from}`,
        );
        // Pages from a URL (lenient): past the end means the last page. An API caller (strict)
        // gets the empty page it asked for.
        const query = mode === "lenient" ? clampPage(requested, count?.total ?? 0) : requested;
        const raw = await runQuery<Record<string, unknown>>(
          tx,
          sql`select ${selectList(schema)} ${from} order by ${orderBy(schema, query)}
            limit ${query.pageSize}::int offset ${(query.page - 1) * query.pageSize}::bigint`,
        );
        const rows = raw.map((row) => toRow(schema, row));
        return {
          schema,
          query,
          rows,
          total: count?.total ?? 0,
          relationTitles: await relationTitles(tx, schema, rows),
        };
      });
    },

    async window(actor, subject, input, offset, limit) {
      const schema = await readableSchema(actor, subject);
      const query = resolveListQuery(schema, { ...input, page: 1 }, "lenient");
      const size = Math.max(1, Math.min(Math.trunc(limit), MAX_PAGE_SIZE));
      const start = Math.max(0, Math.trunc(offset));
      const from = sql`from ${ident(schema.table)} as ${ident(TABLE_ALIAS)} where ${whereClause(schema, query)}`;
      return withActor(actor, async (tx) => {
        const [count] = await runQuery<{ total: number }>(
          tx,
          sql`select count(*)::int as total ${from}`,
        );
        const raw = await runQuery<Record<string, unknown>>(
          tx,
          sql`select ${selectList(schema)} ${from} order by ${orderBy(schema, query)}
            limit ${size}::int offset ${start}::bigint`,
        );
        const rows = raw.map((row) => toRow(schema, row));
        return {
          schema,
          query,
          rows,
          total: count?.total ?? 0,
          relationTitles: await relationTitles(tx, schema, rows),
        };
      });
    },

    async get(actor, subject, id) {
      const schema = await readableSchema(actor, subject);
      if (!uuidPattern.test(id)) return null;
      return withActor(actor, async (tx) => {
        const deleted = schema.softDelete
          ? sql` and ${ident(TABLE_ALIAS, "deleted_at")} is null`
          : sql``;
        const [raw] = await runQuery<Record<string, unknown>>(
          tx,
          sql`select ${selectList(schema)} from ${ident(schema.table)} as ${ident(TABLE_ALIAS)}
            where ${ident(TABLE_ALIAS, schema.idColumn)} = ${id}::uuid${deleted}`,
        );
        if (!raw) return null;
        const record = toRow(schema, raw);
        return { schema, record, relationTitles: await relationTitles(tx, schema, [record]) };
      });
    },

    async storedRelationTitles(actor, subject, stored) {
      let schema: ModelSchema;
      try {
        schema = await readableSchema(actor, subject);
      } catch {
        return new Map();
      }
      // Relations, and reference fields with the field naming their model (a move's source).
      const referenced = new Set(
        schema.fields.flatMap((field) =>
          field.type === "text" && field.reference ? [field.key, field.reference] : [],
        ),
      );
      const relations = schema.fields.filter(
        (field) => field.type === "relation" || referenced.has(field.key),
      );
      const rows = stored.flatMap((row) => {
        if (!row) return [];
        const custom = (row.custom ?? {}) as Record<string, unknown>;
        const values: Record<string, unknown> = {};
        for (const field of relations) {
          if (field.storage.kind === "column") values[field.key] = row[field.storage.column];
          else if (field.storage.kind === "custom") values[field.key] = custom[field.storage.key];
        }
        return [{ values }];
      });
      if (rows.length === 0 || relations.length === 0) return new Map();
      return withActor(actor, (tx) => relationTitles(tx, schema, rows));
    },

    async relationOptions(actor, subject) {
      const schema = await readableSchema(actor, subject);
      const fields = schema.fields.filter(
        (field) => field.type === "relation" && (field.writable || schema.filters.includes(field)),
      );
      const options = new Map<string, RelationOption[]>();
      if (fields.length === 0) return options;
      // Targets the actor may read (a model of a disabled module is not there at all).
      const targets = [
        ...new Set(fields.map((field) => (field.type === "relation" ? field.target : ""))),
      ];
      const readable = new Set<string>();
      for (const target of targets) {
        const access = await resolver.getModelSchema(target, actor).then(
          (found) => found.access.read,
          () => false,
        );
        if (access) readable.add(target);
      }
      await withActor(actor, async (tx) => {
        for (const field of fields) {
          options.set(field.key, await optionsOf(tx, schema, field, readable));
        }
      });
      return options;
    },

    async relationSearch(actor, subject, fieldKey, text) {
      const schema = await readableSchema(actor, subject);
      const field = schema.fields.find((candidate) => candidate.key === fieldKey);
      const q = text.trim().slice(0, SEARCH_MAX_LENGTH);
      if (!field || field.type !== "relation" || !field.writable || q === "") return [];
      const readable =
        field.target === PEOPLE_SUBJECT ||
        (await resolver.getModelSchema(field.target, actor).then(
          (found) => found.access.read,
          () => false,
        ));
      if (!readable) return [];
      return withActor(actor, (tx) => optionsOf(tx, schema, field, new Set([field.target]), q));
    },

    async searchTitles(actor, subject, text, limit) {
      const schema = await readableSchema(actor, subject);
      const q = text.trim().slice(0, SEARCH_MAX_LENGTH);
      if (q === "" || schema.search.length === 0) return [];
      const size = Math.max(1, Math.min(Math.trunc(limit) || 1, MAX_PAGE_SIZE));
      const rows = await withActor(actor, (tx) =>
        runQuery<Record<string, unknown>>(tx, titleSearchQuery(schema, q, size)),
      );
      return rows.map((row) => ({
        id: String(row[ID]),
        title: typeof row.title === "string" ? row.title : "",
      }));
    },

    async matching(actor, subject, selection, max) {
      const schema = await readableSchema(actor, subject);
      const query = resolveListQuery(schema, { ...(selection.query ?? {}), page: 1 }, "strict");
      const ids = (selection.ids ?? []).filter((id) => uuidPattern.test(id));
      const byIds =
        selection.ids === undefined
          ? sql`true`
          : sql`${ident(TABLE_ALIAS, schema.idColumn)} = any(array(select jsonb_array_elements_text(${JSON.stringify(ids)}::text::jsonb))::uuid[])`;
      const limit = Math.max(1, Math.trunc(max));
      const raw = await withActor(actor, (tx) =>
        runQuery<Record<string, unknown>>(
          tx,
          sql`select ${selectList(schema)} from ${ident(schema.table)} as ${ident(TABLE_ALIAS)}
            where ${whereClause(schema, query)} and ${byIds}
            order by ${orderBy(schema, query)}
            limit ${limit + 1}::int`,
        ),
      );
      return {
        schema,
        rows: raw.slice(0, limit).map((row) => toRow(schema, row)),
        more: raw.length > limit,
      };
    },

    async exportCsv(actor, subject, input, { context, write, format = defaultCsvFormat }) {
      const schema = await readableSchema(actor, subject);
      const query = resolveListQuery(schema, { ...input, page: 1 }, "strict");
      const definition = models.get(subject);
      const fields = schema.fields.filter(
        (field) => field.custom || definition?.fields[field.key]?.csv !== false,
      );
      const textual = fields.map((field) => fieldTypes[field.type].textual);
      await write(
        CSV_BOM +
          csvLine(
            fields.map((field) => context.label(field.label)),
            fields.map(() => true),
            format,
          ),
      );
      return withActor(actor, async (tx) => {
        let written = 0;
        // Batches in the list's own order (id tiebreak), so memory stays flat for 50 000 rows.
        while (written < CSV_MAX_ROWS) {
          const limit = Math.min(CSV_BATCH, CSV_MAX_ROWS - written);
          const raw = await runQuery<Record<string, unknown>>(
            tx,
            sql`select ${selectList(schema)} from ${ident(schema.table)} as ${ident(TABLE_ALIAS)}
              where ${whereClause(schema, query)} order by ${orderBy(schema, query)}
              limit ${limit}::int offset ${written}::bigint`,
          );
          if (raw.length === 0) break;
          const rows = raw.map((row) => toRow(schema, row));
          const batchContext = {
            ...context,
            relationTitles: await relationTitles(tx, schema, rows),
          };
          let chunk = "";
          for (const row of rows) {
            chunk += csvLine(
              fields.map((field) => csvValue(field, row.values[field.key], batchContext, format)),
              textual,
              format,
            );
          }
          written += rows.length;
          await write(chunk);
          if (raw.length < limit) break;
        }
        return written;
      });
    },
  };
}
