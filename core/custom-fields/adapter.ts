// The ModelAdapter of custom field definitions (`core.custom_field`, app.core_custom_fields), so
// that creating, editing, reordering, archiving, restoring and hard-deleting a field are change
// sets like any other write: previewed, confirmed with token and count, applied as one audited
// operation, undone from the audit log (DIRECTRICES 3.6, 11.6). Internal only: the custom field
// service builds these change sets (it checks keys, types and options against the data first);
// the generic preview and record service refuse it.
import type { Tx } from "../db";
import { Fragment, ident, join, sql } from "../fields/sql";
import { defaultLocale } from "../i18n/config";
import { runQuery } from "../models/query";
import type { AdapterRecord, FieldValues, ModelAdapter } from "../records/adapter";
import { RecordError } from "../records/errors";

import {
  definitionColumns,
  validateDefinition,
  type DefinitionColumns,
  type DefinitionRules,
} from "./definition";
import { CUSTOM_FIELD_SUBJECT, type LocalizedText } from "./types";

const jsonColumns = new Set(["labels", "help", "default_value", "options"]);
const timeColumns = new Set(["archived_at", "deleted_at"]);

export type DefinitionRow = DefinitionColumns & { readonly id: string };

const table = ident("app", "core_custom_fields");

/** The columns as the audit log stores them (timestamps as to_jsonb text). */
const selection = sql`id::text as id, subject, key, type, labels, help, required, default_value,
  options, show_in_list, searchable, position,
  to_jsonb(archived_at) #>> '{}' as archived_at, to_jsonb(deleted_at) #>> '{}' as deleted_at`;

/** Definitions by id or of one model, in configured order, as the actor (RLS). */
export function readDefinitions(
  tx: Tx,
  where: { readonly ids?: readonly string[]; readonly subject?: string },
  lock = false,
): Promise<DefinitionRow[]> {
  const condition = where.ids
    ? sql`id = any(array(select jsonb_array_elements_text(${JSON.stringify(where.ids)}::text::jsonb))::uuid[])`
    : sql`subject = ${where.subject ?? ""}`;
  return runQuery<DefinitionRow>(
    tx,
    sql`select ${selection} from ${table} where ${condition} order by position, key${
      lock ? sql` for update` : sql``
    }`,
  );
}

export function toRecord(row: DefinitionRow): AdapterRecord {
  const { id, ...values } = row;
  const labels = row.labels as LocalizedText;
  return {
    id,
    values,
    // A hard-deleted field is a tombstone: only undo (restoring deleted_at) may touch it.
    deleted: row.deleted_at !== null,
    title: labels[defaultLocale] ?? Object.values(labels)[0] ?? row.key,
  };
}

/** A bound value of a column: jsonb as JSON text, timestamps as text, never spliced. */
function param(column: string, value: unknown): Fragment {
  if (jsonColumns.has(column)) {
    return value === null || value === undefined
      ? sql`null`
      : sql`${JSON.stringify(value)}::text::jsonb`;
  }
  if (timeColumns.has(column)) return sql`${(value as string | null) ?? null}::timestamptz`;
  return sql`${value as string | number | boolean}`;
}

function checkOwned(values: FieldValues): string[] {
  const columns = Object.keys(values);
  const unknown = columns.filter(
    (column) => !(definitionColumns as readonly string[]).includes(column),
  );
  // A programming error, not input: undo restores only what the audit log recorded.
  if (unknown.length > 0) throw new Error(`core.custom_field does not own ${unknown.join(", ")}`);
  return columns;
}

function assignments(values: FieldValues): Fragment {
  return join(
    checkOwned(values).map((column) => sql`${ident(column)} = ${param(column, values[column])}`),
    ", ",
  );
}

export function createCustomFieldAdapter(rules: DefinitionRules): ModelAdapter {
  async function one(fragment: Fragment, tx: Tx): Promise<AdapterRecord | null> {
    const [row] = await runQuery<DefinitionRow>(tx, fragment);
    return row ? toRecord(row) : null;
  }

  return {
    subject: CUSTOM_FIELD_SUBJECT,
    internalOnly: true,
    validate(input, mode, current) {
      return validateDefinition(
        input,
        mode,
        current?.values as unknown as DefinitionColumns | undefined,
        rules,
      );
    },
    async read(tx, ids, options) {
      if (ids.length === 0) return [];
      return (await readDefinitions(tx, { ids }, options?.lock)).map(toRecord);
    },
    async insert(tx, values) {
      const columns = checkOwned(values);
      const record = await one(
        sql`insert into ${table} (${join(
          columns.map((column) => sql`${ident(column)}`),
          ", ",
        )}) values (${join(
          columns.map((column) => param(column, values[column])),
          ", ",
        )}) returning ${selection}`,
        tx,
      );
      return record as AdapterRecord;
    },
    update(tx, id, patch) {
      if (Object.keys(patch).length === 0) {
        return one(sql`select ${selection} from ${table} where id = ${id}::uuid`, tx);
      }
      return one(
        sql`update ${table} set ${assignments(patch)}
          where id = ${id}::uuid and deleted_at is null returning ${selection}`,
        tx,
      );
    },
    softDelete() {
      // Archive is an update of archived_at; a hard delete goes through the service.
      return Promise.reject(new RecordError("unsupported", { subject: CUSTOM_FIELD_SUBJECT }));
    },
    restore(tx, id, columns) {
      return one(
        sql`update ${table} set ${assignments(columns)} where id = ${id}::uuid returning ${selection}`,
        tx,
      );
    },
    // Undo of a creation archives the field: values written since stay with the records.
    cancelCreate(tx, id) {
      return one(
        sql`update ${table} set archived_at = coalesce(archived_at, now())
          where id = ${id}::uuid and deleted_at is null returning ${selection}`,
        tx,
      );
    },
  };
}
