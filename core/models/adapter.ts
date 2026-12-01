// The ModelAdapter (core/records, 2.3 port) generated from a model definition (DIRECTRICES 1.6,
// 1.9): the record service and the change-set engine work for every model without hand-written
// code. Reads and writes run in the caller's transaction as the actor, so RLS decides; the
// adapter only validates input and maps between field keys and stored columns.
//
// Stored values (AdapterRecord.values) are keyed by column, plus `custom` (the JSONB of custom
// fields) and `deleted_at` for soft-deleting models, in the form the audit log stores them —
// undo writes back exactly what it read. Writes of `custom` are per-key patches (a key set to
// null is removed), so writes to different custom fields of a record never overwrite each other.
import type { Tx } from "../db";
import { canInTransaction } from "../permissions/can";
import {
  fromDb,
  fieldTypes,
  sameFieldValue,
  selectExpression,
  TABLE_ALIAS,
} from "../fields/registry";
import { Fragment, ident, join, sql } from "../fields/sql";
import { hasOptionSource } from "../fields/option-sources";
import type { ChoiceOption, OptionSource, ResolvedField } from "../fields/types";
import { checkValue, isEmptyValue, issueParams, type ValidationKey } from "../fields/validate";
import type {
  AdapterRecord,
  FieldIssue,
  FieldValues,
  ModelAdapter,
  ValidationContext,
  ValidationMode,
  ValidationResult,
} from "../records/adapter";
import { RecordError } from "../records/errors";
import { CUSTOM_COLUMN, isBag } from "../records/values";

import { runQuery } from "./query";
import { canCreate, canDelete, canUpdate, idColumnOf } from "./registry";
import type { ModelDefinition } from "./types";

const ID_ALIAS = "__id";
const VERSION_ALIAS = "__version";

/** The version of a row: `updated_at` in microseconds since the epoch, independent of time zones. */
export function versionExpression(alias: string): Fragment {
  return sql`((extract(epoch from ${ident(alias, "updated_at")}) * 1000000)::bigint)::text`;
}

export interface ModelAdapterOptions {
  /** Built-in fields, resolved (the model registry provides them). */
  readonly fields: readonly ResolvedField[];
  /**
   * The model's active custom fields, read in the write's transaction as the actor (the custom
   * field source). `prepare` loads them; `validate` checks their values with the same field type
   * rules as the built-in fields (DIRECTRICES 11.3).
   */
  readonly customFields?: (tx: Tx) => Promise<readonly ResolvedField[]>;
  /**
   * The options of a named source (core/fields/option-sources.ts), read in the write's
   * transaction: choice fields with `optionsFrom` are validated against them.
   */
  readonly optionSource?: (tx: Tx, source: OptionSource) => Promise<readonly ChoiceOption[]>;
}

type Row = Record<string, unknown>;

/** A write parameter of a column of `field`'s type (lists go in as JSON, never spliced). */
function writeValue(field: ResolvedField | undefined, value: unknown): Fragment {
  if (field && fieldTypes[field.type].family === "list") {
    return sql`array(select jsonb_array_elements_text(${JSON.stringify(value ?? [])}::text::jsonb))`;
  }
  return sql`${value === undefined ? null : (value as string | number | boolean | null)}`;
}

/** `custom` with a per-key patch applied: keys set to null go, the others are set. */
function customMerge(patch: unknown): Fragment {
  const json = JSON.stringify(isBag(patch) ? patch : {});
  return sql`(${ident(TABLE_ALIAS, CUSTOM_COLUMN)} - array(select e.key from jsonb_each(${json}::text::jsonb) as e where e.value = 'null'::jsonb)) || jsonb_strip_nulls(${json}::text::jsonb)`;
}

/** A new record's custom object: the patch without its empty keys. */
function customObject(patch: unknown): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(isBag(patch) ? patch : {}).filter(([, value]) => value !== null),
  );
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
  const writableByColumn = new Map(
    [...writableByKey.values()]
      .filter((field) => field.storage.kind === "column")
      .map((field) => [(field.storage as { column: string }).column, field]),
  );
  // Fields only the module's own actions write (serviceOnly): writable with context.internal.
  const serviceOnlyByKey = new Map(
    options.fields
      .filter(
        (field) =>
          definition.fields[field.key]?.serviceOnly === true && field.storage.kind === "column",
      )
      .map((field) => [field.key, field]),
  );
  const serviceOnlyByColumn = new Map(
    [...serviceOnlyByKey.values()].map((field) => [
      (field.storage as { column: string }).column,
      field,
    ]),
  );
  // Columns that are not fields (e.g. JSONB settings), validated by their own parse.
  const dataColumns = new Map(Object.entries(definition.dataColumns ?? {}));
  const ownedColumns = new Set([
    ...byColumn.keys(),
    ...dataColumns.keys(),
    CUSTOM_COLUMN,
    ...(definition.softDelete ? ["deleted_at"] : []),
  ]);
  const titleField = options.fields.find((field) => field.key === definition.titleField);
  const builtinKeys = new Set(options.fields.map((field) => field.key));

  const returning = join(
    [
      sql`${ident(TABLE_ALIAS, idColumn)} as ${ident(ID_ALIAS)}`,
      ...stored.map(
        (field) =>
          sql`${selectExpression(field)} as ${ident((field.storage as { column: string }).column)}`,
      ),
      ...[...dataColumns.keys()].map(
        (column) => sql`${ident(TABLE_ALIAS, column)} as ${ident(column)}`,
      ),
      sql`${ident(TABLE_ALIAS, "custom")} as ${ident("custom")}`,
      sql`${versionExpression(TABLE_ALIAS)} as ${ident(VERSION_ALIAS)}`,
      ...(definition.softDelete
        ? [sql`to_jsonb(${ident(TABLE_ALIAS, "deleted_at")}) #>> '{}' as ${ident("deleted_at")}`]
        : []),
    ],
    ", ",
  );

  function toRecord(row: Row): AdapterRecord {
    const values: Record<string, unknown> = {};
    for (const [column, field] of byColumn) values[column] = fromDb(field, row[column]);
    for (const column of dataColumns.keys()) values[column] = row[column] ?? null;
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
      ...(typeof row[VERSION_ALIAS] === "string" ? { version: row[VERSION_ALIAS] } : {}),
    };
  }

  async function one(tx: Tx, fragment: Fragment): Promise<AdapterRecord | null> {
    const [row] = await runQuery<Row>(tx, fragment);
    return row ? toRecord(row) : null;
  }

  /** The write parameter of a stored column: a field's, or a data column's (JSON as jsonb). */
  function columnValue(column: string, value: unknown): Fragment {
    const data = dataColumns.get(column);
    if (data?.json) {
      return value === null || value === undefined
        ? sql`${null}`
        : sql`${JSON.stringify(value)}::text::jsonb`;
    }
    return writeValue(byColumn.get(column), value);
  }

  function assignments(values: FieldValues): Fragment {
    return join(
      Object.entries(values).map(([column, value]) => {
        if (column === CUSTOM_COLUMN) return sql`${ident(CUSTOM_COLUMN)} = ${customMerge(value)}`;
        return sql`${ident(column)} = ${columnValue(column, value)}`;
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
    context?: ValidationContext,
  ): ValidationResult {
    if (input === null || typeof input !== "object" || Array.isArray(input)) {
      return { ok: false, issues: [{ field: "values", messageKey: "validation.invalid" }] };
    }
    const customFields = new Map(
      (context?.customFields ?? [])
        .filter((field) => !builtinKeys.has(field.key))
        .map((field) => [field.key, field]),
    );
    const issues: FieldIssue[] = [];
    const values: Record<string, unknown> = {};
    // Per key; null means "no value" (the key is removed from `custom`).
    const customPatch: Record<string, unknown> = {};

    const invalid = (field: ResolvedField, rule: ValidationKey) =>
      issues.push({
        field: field.key,
        messageKey: `validation.${rule}`,
        params: issueParams(field, rule),
      });

    const takeCustom = (key: string, raw: unknown) => {
      const field = customFields.get(key);
      // Unknown, archived or deleted custom fields are not writable (11.3).
      if (!field || !field.writable) {
        issues.push({ field: key, messageKey: "validation.notWritable" });
        return;
      }
      const check = checkValue(field, raw);
      if (!check.ok) invalid(field, check.key ?? "invalid");
      // No value is stored as no key; a custom yes/no stores only "yes" (it reads as "no"
      // without a key, fields/registry fromDb), so an untouched form changes nothing.
      else
        customPatch[key] = isEmptyValue(check.value) || check.value === false ? null : check.value;
    };

    for (const [name, raw] of Object.entries(input as Record<string, unknown>)) {
      // Stored form (a planned write checked again at apply): a column names its field.
      const columnField = context?.stored
        ? (writableByColumn.get(name) ??
          (context.internal ? serviceOnlyByColumn.get(name) : undefined))
        : undefined;
      const key = columnField ? columnField.key : name;
      // Stored form: `custom` as a per-key patch.
      if (key === CUSTOM_COLUMN && isBag(raw)) {
        for (const [customKey, value] of Object.entries(raw)) takeCustom(customKey, value);
        continue;
      }
      const data = dataColumns.get(key);
      if (data) {
        const parsed = data.parse(raw, current?.values[key]);
        if (parsed.ok) values[key] = parsed.value;
        else issues.push(...parsed.issues);
        continue;
      }
      // A field the actor may not see is not writable either (visibleTo, carried over from 2.4).
      if (context?.hiddenFields?.has(key)) {
        issues.push({ field: key, messageKey: "validation.notWritable" });
        continue;
      }
      const declared =
        writableByKey.get(key) ?? (context?.internal ? serviceOnlyByKey.get(key) : undefined);
      if (!declared) {
        takeCustom(key, raw);
        continue;
      }
      // Options from a source: those of this transaction (none without them: nothing passes).
      const field = hasOptionSource(declared)
        ? ({
            ...declared,
            options: context?.sourcedOptions?.get(declared.key) ?? [],
          } as ResolvedField)
        : declared;
      const check = checkValue(field, raw);
      if (!check.ok) {
        invalid(field, check.key ?? "invalid");
        continue;
      }
      if (field.storage.kind === "column") {
        const column = field.storage.column;
        const previous = current?.values[column];
        // Same value in another spelling (e.g. an instant): keep the stored form, no change.
        values[column] =
          current && sameFieldValue(field, previous, check.value) ? previous : check.value;
      }
    }

    if (mode === "create") {
      for (const field of writableByKey.values()) {
        const given =
          Object.hasOwn(input, field.key) ||
          (context?.stored === true &&
            field.storage.kind === "column" &&
            Object.hasOwn(input, field.storage.column));
        if (field.required && !given) {
          issues.push({ field: field.key, messageKey: "validation.required" });
        }
      }
      for (const field of customFields.values()) {
        if (!field.writable || Object.hasOwn(customPatch, field.key)) continue;
        // A new record without a value gets the field's default (SPEC "default value").
        if (field.defaultValue !== undefined && field.defaultValue !== null) {
          customPatch[field.key] = field.defaultValue;
        } else if (field.required) {
          issues.push({ field: field.key, messageKey: "validation.required" });
        }
      }
    }
    if (issues.length > 0) return { ok: false, issues };
    if (Object.keys(customPatch).length > 0) {
      values[CUSTOM_COLUMN] = mode === "create" ? customObject(customPatch) : customPatch;
    }
    return { ok: true, values };
  }

  const notDeleted = definition.softDelete
    ? sql` and ${ident(TABLE_ALIAS, "deleted_at")} is null`
    : sql``;
  const byId = (id: string) => sql`${ident(TABLE_ALIAS, idColumn)} = ${id}::uuid`;
  const unsupported = () => new RecordError("unsupported", { subject: definition.subject });
  // Append-only: nothing changes a written record (the database has no update grant either).
  const appendOnly = !canUpdate(definition);

  function markDeleted(tx: Tx, id: string): Promise<AdapterRecord | null> {
    if (!definition.softDelete) return Promise.reject(unsupported());
    return one(
      tx,
      sql`update ${table} as ${alias} set ${ident("deleted_at")} = now()
        where ${byId(id)}${notDeleted} returning ${returning}`,
    );
  }

  // Undo of a create sets the status to "cancelled" when the status field offers it and is a
  // stored column (not a computed state, as an invoice's), else it soft-deletes the record (3.6).
  const statusDef = definition.statusField ? definition.fields[definition.statusField] : undefined;
  const cancelsByStatus =
    statusDef?.type === "choice" &&
    !statusDef.expression &&
    statusDef.options.some((o) => o.value === "cancelled");

  const loadCustomFields = options.customFields;
  const loadOptions = options.optionSource;
  const sourced = options.fields.filter(hasOptionSource);
  // Fields shown only to some actors (e.g. a product's cost): checked as the writing actor.
  const guarded = Object.entries(definition.fields).flatMap(([key, field]) =>
    field.visibleTo ? [{ key, rule: field.visibleTo }] : [],
  );
  async function prepare(tx: Tx): Promise<ValidationContext> {
    const sourcedOptions = new Map<string, readonly ChoiceOption[]>();
    if (loadOptions) {
      for (const field of sourced) {
        sourcedOptions.set(field.key, await loadOptions(tx, field.optionsFrom));
      }
    }
    const hiddenFields = new Set<string>();
    for (const { key, rule } of guarded) {
      if (!(await canInTransaction(tx, rule.subject, rule.level))) hiddenFields.add(key);
    }
    return {
      ...(loadCustomFields ? { customFields: await loadCustomFields(tx) } : {}),
      ...(sourced.length > 0 ? { sourcedOptions } : {}),
      ...(hiddenFields.size > 0 ? { hiddenFields } : {}),
    };
  }
  const adapter: ModelAdapter = {
    subject: definition.subject,
    validate,
    ...(definition.selfEdit ? { selfFields: definition.selfEdit.fields } : {}),
    ...(definition.serviceWrites ? { internalOnly: true } : {}),
    ...(loadCustomFields || sourced.length > 0 || guarded.length > 0 ? { prepare } : {}),
    async read(tx, ids, readOptions) {
      if (ids.length === 0) return [];
      const rows = await runQuery<Row>(
        tx,
        sql`select ${returning} from ${table} as ${alias}
          where ${ident(TABLE_ALIAS, idColumn)} = any(array(select jsonb_array_elements_text(${JSON.stringify(ids)}::text::jsonb))::uuid[])
          ${
            // Locks taken in id order: two batches over overlapping records wait for each
            // other instead of deadlocking. NO KEY UPDATE: the writes that follow change values,
            // never the row's id, so inserts that reference it (a stock move's product, which
            // takes KEY SHARE) need not wait. A later delete upgrades the lock itself.
            readOptions?.lock
              ? sql`order by ${ident(TABLE_ALIAS, idColumn)} for no key update of ${alias}`
              : sql``
          }`,
      );
      return rows.map(toRecord);
    },
    async insert(tx, values, insertOptions) {
      if (!canCreate(definition) && !insertOptions?.internal) throw unsupported();
      checkOwned(values);
      // The id of a record born elsewhere (a profile's Auth account): internal inserts only.
      const fixedId = insertOptions?.internal ? insertOptions.id : undefined;
      const columns = Object.keys(values);
      if (columns.length === 0 && fixedId === undefined) {
        return (await one(
          tx,
          sql`insert into ${table} as ${alias} default values returning ${returning}`,
        )) as AdapterRecord;
      }
      const names = [
        ...(fixedId === undefined ? [] : [sql`${ident(idColumn)}`]),
        ...columns.map((c) => sql`${ident(c)}`),
      ];
      const params = [
        ...(fixedId === undefined ? [] : [sql`${fixedId}::uuid`]),
        ...columns.map((column) =>
          column === CUSTOM_COLUMN
            ? sql`${JSON.stringify(customObject(values[column]))}::text::jsonb`
            : columnValue(column, values[column]),
        ),
      ];
      const record = await one(
        tx,
        sql`insert into ${table} as ${alias} (${join(names, ", ")})
          values (${join(params, ", ")})
          returning ${returning}`,
      );
      return record as AdapterRecord;
    },
    update(tx, id, patch) {
      if (appendOnly) return Promise.reject(unsupported());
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
      if (appendOnly) return Promise.reject(unsupported());
      checkOwned(columns);
      return one(
        tx,
        sql`update ${table} as ${alias} set ${assignments(columns)}
          where ${byId(id)} returning ${returning}`,
      );
    },
    async cancelCreate(tx, id) {
      if (cancelsByStatus) {
        const column = statusDef?.column ?? definition.statusField;
        return one(
          tx,
          sql`update ${table} as ${alias} set ${ident(column as string)} = ${"cancelled"}
            where ${byId(id)} returning ${returning}`,
        );
      }
      // Undo of a create: soft delete — the creator's own undo needs no delete level; another's
      // does (the soft-delete guard; changes/engine.ts checkCancelRights).
      return markDeleted(tx, id);
    },
    cancelsCreate: definition.softDelete || cancelsByStatus,
    ...(appendOnly ? { appendOnly: true } : {}),
    ...(canCreate(definition) ? {} : { creatable: false }),
    cancelSoftDeletes: definition.softDelete && !cancelsByStatus,
    ...(definition.lockedReason ? { lockedReason: definition.lockedReason } : {}),
    ...(definition.undoStrategy ? { undoStrategy: definition.undoStrategy } : {}),
    ...(definition.writeOrder ? { writeOrder: definition.writeOrder } : {}),
  };
  return adapter;
}
