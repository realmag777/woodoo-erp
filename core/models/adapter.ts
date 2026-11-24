// The ModelAdapter (core/records, 2.3 port) generated from a model definition (DIRECTRICES 1.6,
// 1.9): the record service and the change-set engine work for every model without hand-written
// code. Reads and writes run in the caller's transaction as the actor, so RLS decides; the
// adapter only validates input and maps between field keys and stored columns.
//
// Stored values (AdapterRecord.values) are keyed by column, plus `custom` (the JSONB of custom
// fields) and `deleted_at` for soft-deleting models, in the form the audit log stores them —
// undo writes back exactly what it read.
import type { Tx } from "../db";
import {
  fromDb,
  fieldTypes,
  sameFieldValue,
  selectExpression,
  TABLE_ALIAS,
} from "../fields/registry";
import { Fragment, ident, join, sql } from "../fields/sql";
import type { ResolvedField } from "../fields/types";
import { checkValue, issueParams } from "../fields/validate";
import type {
  AdapterRecord,
  FieldIssue,
  FieldValues,
  ModelAdapter,
  ValidationMode,
  ValidationResult,
} from "../records/adapter";
import { RecordError } from "../records/errors";

import { runQuery } from "./query";
import { canCreate, canDelete, idColumnOf } from "./registry";
import type { ModelDefinition } from "./types";

const ID_ALIAS = "__id";

export interface ModelAdapterOptions {
  /** Built-in fields, resolved (the model registry provides them). */
  readonly fields: readonly ResolvedField[];
  /**
   * Custom fields to validate and store in `custom` (2.5 plugs its source in). Synchronous:
   * the caller loads them before a write.
   */
  readonly customFields?: () => readonly ResolvedField[];
}

type Row = Record<string, unknown>;

/** A write parameter of a column of `field`'s type (lists go in as JSON, never spliced). */
function writeValue(field: ResolvedField | undefined, value: unknown): Fragment {
  if (field && fieldTypes[field.type].family === "list") {
    return sql`array(select jsonb_array_elements_text(${JSON.stringify(value ?? [])}::text::jsonb))`;
  }
  return sql`${value === undefined ? null : (value as string | number | boolean | null)}`;
}

export function createModelAdapter(
  definition: ModelDefinition,
  options: ModelAdapterOptions,
): ModelAdapter {
  const table = ident(definition.table);
  const alias = ident(TABLE_ALIAS);
  const idColumn = idColumnOf(definition);
  const stored = options.fields.filter((field) => field.storage.kind === "column");
  const byColumn = new Map(
    stored.map((field) => [(field.storage as { column: string }).column, field]),
  );
  const writableByKey = new Map(
    options.fields.filter((field) => field.writable).map((field) => [field.key, field]),
  );
  const ownedColumns = new Set([
    ...byColumn.keys(),
    "custom",
    ...(definition.softDelete ? ["deleted_at"] : []),
  ]);
  const titleField = options.fields.find((field) => field.key === definition.titleField);

  const returning = join(
    [
      sql`${ident(TABLE_ALIAS, idColumn)} as ${ident(ID_ALIAS)}`,
      ...stored.map(
        (field) =>
          sql`${selectExpression(field)} as ${ident((field.storage as { column: string }).column)}`,
      ),
      sql`${ident(TABLE_ALIAS, "custom")} as ${ident("custom")}`,
      ...(definition.softDelete
        ? [sql`to_jsonb(${ident(TABLE_ALIAS, "deleted_at")}) #>> '{}' as ${ident("deleted_at")}`]
        : []),
    ],
    ", ",
  );

  function toRecord(row: Row): AdapterRecord {
    const values: Record<string, unknown> = {};
    for (const [column, field] of byColumn) values[column] = fromDb(field, row[column]);
    values.custom = (row.custom as Record<string, unknown> | null) ?? {};
    if (definition.softDelete) values.deleted_at = row.deleted_at ?? null;
    const title =
      titleField && titleField.storage.kind === "column"
        ? values[titleField.storage.column]
        : undefined;
    return {
      id: String(row[ID_ALIAS]),
      values,
      deleted: definition.softDelete && row.deleted_at !== null && row.deleted_at !== undefined,
      ...(typeof title === "string" && title !== "" ? { title } : {}),
    };
  }

  async function one(tx: Tx, fragment: Fragment): Promise<AdapterRecord | null> {
    const [row] = await runQuery<Row>(tx, fragment);
    return row ? toRecord(row) : null;
  }

  function assignments(values: FieldValues): Fragment {
    return join(
      Object.entries(values).map(([column, value]) => {
        if (column === "custom")
          return sql`${ident("custom")} = ${JSON.stringify(value ?? {})}::text::jsonb`;
        return sql`${ident(column)} = ${writeValue(byColumn.get(column), value)}`;
      }),
      ", ",
    );
  }

  function checkOwned(values: FieldValues): void {
    const foreign = Object.keys(values).filter((column) => !ownedColumns.has(column));
    // A programming error, not input: undo only restores what the audit log says it changed.
    if (foreign.length > 0)
      throw new Error(`${definition.subject} does not own ${foreign.join(", ")}`);
  }

  function validate(
    input: unknown,
    mode: ValidationMode,
    current?: AdapterRecord,
  ): ValidationResult {
    if (input === null || typeof input !== "object" || Array.isArray(input)) {
      return { ok: false, issues: [{ field: "values", messageKey: "validation.invalid" }] };
    }
    const entries = Object.entries(input as Record<string, unknown>);
    const customFields = new Map(
      (options.customFields?.() ?? []).map((field) => [field.key, field]),
    );
    const issues: FieldIssue[] = [];
    const values: Record<string, unknown> = {};
    const customPatch: Record<string, unknown> = {};

    for (const [key, raw] of entries) {
      const field = writableByKey.get(key) ?? customFields.get(key);
      if (!field || !field.writable) {
        issues.push({ field: key, messageKey: "validation.notWritable" });
        continue;
      }
      const check = checkValue(field, raw);
      if (!check.ok) {
        const rule = check.key ?? "invalid";
        issues.push({
          field: key,
          messageKey: `validation.${rule}`,
          params: issueParams(field, rule),
        });
        continue;
      }
      if (field.storage.kind === "custom") customPatch[field.storage.key] = check.value;
      else if (field.storage.kind === "column") {
        const column = field.storage.column;
        const previous = current?.values[column];
        // Same value in another spelling (e.g. an instant): keep the stored form, no change.
        values[column] =
          current && sameFieldValue(field, previous, check.value) ? previous : check.value;
      }
    }

    if (mode === "create") {
      for (const field of [...writableByKey.values(), ...customFields.values()]) {
        if (field.required && !Object.hasOwn(input, field.key)) {
          issues.push({ field: field.key, messageKey: "validation.required" });
        }
      }
    }
    if (issues.length > 0) return { ok: false, issues };
    if (Object.keys(customPatch).length > 0) {
      const base = (current?.values.custom as Record<string, unknown> | undefined) ?? {};
      values.custom = { ...base, ...customPatch };
    }
    return { ok: true, values };
  }

  const notDeleted = definition.softDelete
    ? sql` and ${ident(TABLE_ALIAS, "deleted_at")} is null`
    : sql``;
  const byId = (id: string) => sql`${ident(TABLE_ALIAS, idColumn)} = ${id}::uuid`;
  const unsupported = () => new RecordError("unsupported", { subject: definition.subject });

  function markDeleted(tx: Tx, id: string): Promise<AdapterRecord | null> {
    if (!definition.softDelete) return Promise.reject(unsupported());
    return one(
      tx,
      sql`update ${table} as ${alias} set ${ident("deleted_at")} = now()
        where ${byId(id)}${notDeleted} returning ${returning}`,
    );
  }

  const adapter: ModelAdapter = {
    subject: definition.subject,
    validate,
    async read(tx, ids, readOptions) {
      if (ids.length === 0) return [];
      const rows = await runQuery<Row>(
        tx,
        sql`select ${returning} from ${table} as ${alias}
          where ${ident(TABLE_ALIAS, idColumn)} = any(array(select jsonb_array_elements_text(${JSON.stringify(ids)}::text::jsonb))::uuid[])
          ${readOptions?.lock ? sql`for update of ${alias}` : sql``}`,
      );
      return rows.map(toRecord);
    },
    async insert(tx, values) {
      if (!canCreate(definition)) throw unsupported();
      checkOwned(values);
      const columns = Object.keys(values);
      if (columns.length === 0) {
        return (await one(
          tx,
          sql`insert into ${table} as ${alias} default values returning ${returning}`,
        )) as AdapterRecord;
      }
      const record = await one(
        tx,
        sql`insert into ${table} as ${alias} (${join(
          columns.map((c) => sql`${ident(c)}`),
          ", ",
        )})
          values (${join(
            columns.map((column) =>
              column === "custom"
                ? sql`${JSON.stringify(values[column] ?? {})}::text::jsonb`
                : writeValue(byColumn.get(column), values[column]),
            ),
            ", ",
          )})
          returning ${returning}`,
      );
      return record as AdapterRecord;
    },
    update(tx, id, patch) {
      checkOwned(patch);
      if (Object.keys(patch).length === 0) {
        return one(
          tx,
          sql`select ${returning} from ${table} as ${alias} where ${byId(id)}${notDeleted}`,
        );
      }
      return one(
        tx,
        sql`update ${table} as ${alias} set ${assignments(patch)}
          where ${byId(id)}${notDeleted} returning ${returning}`,
      );
    },
    softDelete(tx, id) {
      if (!canDelete(definition)) return Promise.reject(unsupported());
      return markDeleted(tx, id);
    },
    restore(tx, id, columns) {
      checkOwned(columns);
      return one(
        tx,
        sql`update ${table} as ${alias} set ${assignments(columns)}
          where ${byId(id)} returning ${returning}`,
      );
    },
    async cancelCreate(tx, id) {
      const status = definition.statusField ? definition.fields[definition.statusField] : undefined;
      if (status?.type === "choice" && status.options.some((o) => o.value === "cancelled")) {
        const column = status.column ?? definition.statusField;
        return one(
          tx,
          sql`update ${table} as ${alias} set ${ident(column as string)} = ${"cancelled"}
            where ${byId(id)} returning ${returning}`,
        );
      }
      // Undo of a create: soft delete even where people may not delete (3.6).
      return markDeleted(tx, id);
    },
    ...(definition.lockedReason ? { lockedReason: definition.lockedReason } : {}),
    ...(definition.undoStrategy ? { undoStrategy: definition.undoStrategy } : {}),
  };
  return adapter;
}
