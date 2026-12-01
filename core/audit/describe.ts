// Before → after of one audit entry, per field, for people (DIRECTRICES 3.4, 4.4; docs/design.md
// 13.3): labels from the effective schema (custom fields included), values formatted in the
// active locale through the field type registry. What the actor may not see never shows:
// housekeeping columns, the model's id, columns excluded from the audit, anything named like a
// secret, and built-in fields the schema hides from this actor (`visibleTo`). A column or a
// custom key the model no longer knows (a removed or archived field) is shown by its key and
// marked, with its raw value.
import { fieldTypes, formatValue, fromDb, type FormatContext } from "../fields/registry";
import type { ResolvedField } from "../fields/types";
import type { DataColumnDef, HistoryColumnDef } from "../models/types";
import { CUSTOM_COLUMN } from "../records/values";

import type { AuditAction } from "./query";

export interface AuditValues {
  readonly action: AuditAction;
  readonly before: Readonly<Record<string, unknown>> | null;
  readonly after: Readonly<Record<string, unknown>> | null;
  readonly changedFields: readonly string[];
}

/** What describing needs of the entry's model, for this actor. */
export interface DescribeModel {
  /** Every built-in field of the model (the registry's, whoever the actor is). */
  readonly builtin: readonly ResolvedField[];
  /** Keys of the fields this actor may see (the effective schema). */
  readonly visible: ReadonlySet<string>;
  /** The model's active custom fields for this actor. */
  readonly custom: readonly ResolvedField[];
  readonly dataColumns?: Readonly<Record<string, DataColumnDef>>;
  /** Other columns: labelled or hidden (the model's `historyColumns`). */
  readonly historyColumns?: Readonly<Record<string, HistoryColumnDef>>;
  readonly idColumn: string;
}

/** A history column's value as people read it (an instant in their zone, else the text). */
export function historyValue(
  def: Exclude<HistoryColumnDef, "hidden">,
  value: unknown,
  context: Pick<FormatContext, "formatters">,
): string {
  if (value === null || value === undefined || value === "") return "";
  if (def.format === "datetime" && typeof value === "string") {
    return context.formatters.dateTime(value);
  }
  return rawText(value);
}

export interface DescribeContext extends FormatContext {
  /** Label of `deleted_at` (a soft delete or its undo). */
  readonly deletedLabel: string;
}

export interface ChangeRow {
  /** The column, or `custom.<key>` for a custom field. */
  readonly name: string;
  /** The field's label; for an unknown field, its key. */
  readonly label: string;
  readonly before: string;
  readonly after: string;
  /** The model does not know this field (any more): shown by its key and marked. */
  readonly unknown: boolean;
}

/** Columns no person needs to read in a change: bookkeeping, set by the database. */
const housekeeping = new Set(["id", "created_at", "created_by", "updated_at", "updated_by"]);
/** Columns that may hold a secret, whatever the table: never shown. */
const secretPattern = /(^|_)(secret|password|passwd|token|hash|salt|api_key|private_key)(_|$)/i;
const RAW_MAX = 200;

export function isSecretColumn(name: string): boolean {
  return secretPattern.test(name);
}

/** Bookkeeping or secret: a column no change row shows, whatever the model. */
export function isHiddenColumn(name: string): boolean {
  return housekeeping.has(name) || isSecretColumn(name);
}

/**
 * The changed columns of an entry that this actor may see named (the CSV export): the same
 * columns the drawer leaves out are left out here — bookkeeping, the id, excluded and
 * secret-named columns, and built-in fields the schema hides from this actor (`visibleTo`).
 */
export function visibleChangedFields(
  changed: readonly string[],
  model: DescribeModel | null,
  excluded: readonly string[] = [],
): string[] {
  const hidden = new Set([...housekeeping, ...excluded, ...(model ? [model.idColumn] : [])]);
  const hiddenFields = new Set(
    (model?.builtin ?? [])
      .filter((field) => field.storage.kind === "column" && !model?.visible.has(field.key))
      .map((field) => (field.storage as { column: string }).column),
  );
  return changed.filter(
    (column) => !hidden.has(column) && !isSecretColumn(column) && !hiddenFields.has(column),
  );
}

/**
 * The changed columns of an entry as people name them (the CSV export), from
 * visibleChangedFields: field labels, data and history column labels (hidden ones left out),
 * `customLabel` for custom fields, `deletedLabel` for the soft-delete mark, else the column.
 */
export function changedFieldLabels(
  columns: readonly string[],
  model: DescribeModel | null,
  context: Pick<FormatContext, "label"> & {
    readonly deletedLabel: string;
    readonly customLabel: string;
  },
): string[] {
  const byColumn = new Map(
    (model?.builtin ?? [])
      .filter((field) => field.storage.kind === "column")
      .map((field) => [(field.storage as { column: string }).column, field]),
  );
  return columns.flatMap((column) => {
    // Hidden in history, a field too (an internal figure such as a rate in basis points).
    if (model?.historyColumns?.[column] === "hidden") return [];
    const field = byColumn.get(column);
    if (field) return [context.label(field.label)];
    const data = model?.dataColumns?.[column];
    if (data) return [context.label(data.label)];
    const history = model?.historyColumns?.[column];
    if (history) return [context.label(history.label)];
    if (column === CUSTOM_COLUMN) return [context.customLabel];
    if (column === "deleted_at") return [context.deletedLabel];
    return [column];
  });
}

/** A value the model cannot format: as text, cut to a sensible length. */
export function rawText(value: unknown): string {
  if (value === null || value === undefined) return "";
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return text.length > RAW_MAX ? `${text.slice(0, RAW_MAX - 1)}…` : text;
}

function bag(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** The columns the entry is about: what changed, or what a created or deleted row held. */
function columnsOf(entry: AuditValues): string[] {
  if (entry.action === "update") return [...entry.changedFields];
  const values = bag(entry.action === "insert" ? entry.after : entry.before);
  return Object.keys(values).filter((column) => {
    const value = values[column];
    if (value === null || value === undefined) return false;
    return column !== CUSTOM_COLUMN || Object.keys(bag(value)).length > 0;
  });
}

function formatField(field: ResolvedField, value: unknown, context: FormatContext): string {
  const normal = fromDb(field, value);
  const shown = formatValue(field, normal, context);
  // A relation without a title the actor may read shows its id rather than nothing.
  if (shown === "" && fieldTypes[field.type].family === "relation") return rawText(value);
  return shown;
}

/**
 * The rows of an entry, in the model's order: built-in fields, data columns, custom fields,
 * the soft-delete mark, then unknown fields by key. `model` null: a subject that is not a model
 * (every column shown by key, secrets and bookkeeping still hidden).
 */
export function describeEntry(
  entry: AuditValues,
  model: DescribeModel | null,
  context: DescribeContext,
  excluded: readonly string[] = [],
): ChangeRow[] {
  const before = bag(entry.before);
  const after = bag(entry.after);
  const hidden = new Set([...housekeeping, ...excluded, ...(model ? [model.idColumn] : [])]);
  const columns = columnsOf(entry).filter(
    (column) => !hidden.has(column) && !isSecretColumn(column),
  );
  const byColumn = new Map(
    (model?.builtin ?? [])
      .filter((field) => field.storage.kind === "column")
      .map((field) => [(field.storage as { column: string }).column, field]),
  );
  const order = new Map((model?.builtin ?? []).map((field, index) => [field.key, index]));

  const known: { rank: number; row: ChangeRow }[] = [];
  const unknown: ChangeRow[] = [];
  const unknownRow = (name: string, from: unknown, to: unknown): ChangeRow => ({
    name,
    label: name,
    before: rawText(from),
    after: rawText(to),
    unknown: true,
  });

  for (const column of columns) {
    if (column === CUSTOM_COLUMN) {
      const from = bag(before[column]);
      const to = bag(after[column]);
      const keys = [...new Set([...Object.keys(from), ...Object.keys(to)])].sort();
      for (const key of keys) {
        if (same(from[key], to[key]) || isSecretColumn(key)) continue;
        const index = model?.custom.findIndex(
          (field) => field.storage.kind === "custom" && field.storage.key === key,
        );
        const field = index !== undefined && index >= 0 ? model?.custom[index] : undefined;
        if (!field) {
          unknown.push(unknownRow(`${CUSTOM_COLUMN}.${key}`, from[key], to[key]));
          continue;
        }
        known.push({
          rank: 3000 + (index as number),
          row: {
            name: `${CUSTOM_COLUMN}.${key}`,
            label: context.label(field.label),
            before: formatField(field, from[key], context),
            after: formatField(field, to[key], context),
            unknown: false,
          },
        });
      }
      continue;
    }
    if (model?.historyColumns?.[column] === "hidden") continue;
    const field = byColumn.get(column);
    if (field) {
      // A field this actor may not see is left out entirely, not shown as unknown.
      if (!model?.visible.has(field.key)) continue;
      known.push({
        rank: order.get(field.key) ?? 0,
        row: {
          name: column,
          label: context.label(field.label),
          before: formatField(field, before[column], context),
          after: formatField(field, after[column], context),
          unknown: false,
        },
      });
      continue;
    }
    const data = model?.dataColumns?.[column];
    if (data) {
      known.push({
        rank: 2000,
        row: {
          name: column,
          label: context.label(data.label),
          before: before[column] === undefined ? "" : data.describe(before[column], context),
          after: after[column] === undefined ? "" : data.describe(after[column], context),
          unknown: false,
        },
      });
      continue;
    }
    const history = model?.historyColumns?.[column];
    if (history) {
      known.push({
        rank: 2500,
        row: {
          name: column,
          label: context.label(history.label),
          before: historyValue(history, before[column], context),
          after: historyValue(history, after[column], context),
          unknown: false,
        },
      });
      continue;
    }
    if (column === "deleted_at") {
      const show = (value: unknown) =>
        typeof value === "string" ? context.formatters.dateTime(value) : "";
      known.push({
        rank: 4000,
        row: {
          name: column,
          label: context.deletedLabel,
          before: show(before[column]),
          after: show(after[column]),
          unknown: false,
        },
      });
      continue;
    }
    unknown.push(unknownRow(column, before[column], after[column]));
  }

  return [
    ...known.sort((a, b) => a.rank - b.rank).map((entry) => entry.row),
    ...unknown.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)),
  ];
}
