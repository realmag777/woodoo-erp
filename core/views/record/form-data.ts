// What the generic form needs from the server for one record (DIRECTRICES 1.6): its sections
// (all, or some by title for a partial form), the fields with labels in the active language, the
// stored values and the formatted read-only values. Shared by the record page and the pages that
// show part of a model (Settings sections).
import "server-only";

import { formatValue } from "@/core/fields/registry";
import { RELATION_OPTIONS_MAX, type RelationOption } from "@/core/data/service";
import type { ClientField } from "@/core/fields/client";
import type { ResolvedField } from "@/core/fields/types";
import type { ModelSchema } from "@/core/models/resolver";
import type { FieldValues } from "@/core/records/adapter";

import { toClientField, type ViewContext } from "../format";

import type { FormSectionView } from "./form-view";

export interface RecordFormData {
  readonly sections: readonly FormSectionView[];
  readonly fields: Readonly<Record<string, ClientField>>;
  readonly values: Readonly<Record<string, unknown>>;
  readonly displays: Readonly<Record<string, string>>;
  /** The keys of the fields in the chosen sections. */
  readonly keys: readonly string[];
}

export function buildFormData(
  schema: ModelSchema,
  record: { readonly values: FieldValues },
  context: ViewContext,
  options: {
    readonly relationTitles?: ReadonlyMap<string, string>;
    /** Only the sections with these title keys (default: every section). */
    readonly sections?: readonly string[];
    /** What each relation field may point at (data service `relationOptions`). */
    readonly relationOptions?: ReadonlyMap<string, readonly RelationOption[]>;
  } = {},
): RecordFormData {
  const relationTitles = options.relationTitles ?? new Map<string, string>();
  const formatContext = { ...context, relationTitles };
  /** A relation field's choices: its options, plus the current value when they lack it. */
  const choicesOf = (
    key: string,
  ): { value: string; label: string; group?: string }[] | undefined => {
    const offered = options.relationOptions?.get(key);
    const value = record.values[key];
    const currentTitle = typeof value === "string" ? relationTitles.get(value) : undefined;
    if (!offered) {
      return relationTitles.size > 0
        ? [...relationTitles].map(([id, label]) => ({ value: id, label }))
        : undefined;
    }
    const list = offered.map((option) => ({
      value: option.value,
      label: option.label,
      ...(option.group ? { group: option.group } : {}),
    }));
    if (typeof value === "string" && currentTitle && !list.some((o) => o.value === value)) {
      list.unshift({ value, label: currentTitle });
    }
    return list;
  };
  const chosen = schema.form.filter(
    (section) => !options.sections || options.sections.includes(section.title),
  );
  const fields = Object.fromEntries(
    schema.fields.map((field) => [
      field.key,
      toClientField(
        field,
        context,
        field.type === "relation" ? choicesOf(field.key) : undefined,
        (options.relationOptions?.get(field.key)?.length ?? 0) >= RELATION_OPTIONS_MAX,
      ),
    ]),
  );
  // A number with a unit field reads "38 kg" on the form too, as in lists (round 2, P05).
  const withUnit = (field: ResolvedField, display: string) => {
    const unitKey = field.type === "number" ? field.unitField : undefined;
    const unitField = unitKey ? schema.field(unitKey) : undefined;
    if (display === "" || !unitField) return display;
    const unit = formatValue(unitField, record.values[unitField.key], formatContext);
    return unit ? `${display} ${unit}` : display;
  };
  const displays = Object.fromEntries(
    schema.fields.map((field) => [
      field.key,
      withUnit(field, formatValue(field, record.values[field.key], formatContext)),
    ]),
  );
  const sections = chosen.map((section) => ({
    title: context.label(section.title),
    ...(section.description ? { description: context.label(section.description) } : {}),
    rows: section.rows,
  }));
  return {
    sections,
    fields,
    values: record.values,
    displays,
    keys: chosen.flatMap((section) => section.rows.flat()),
  };
}
