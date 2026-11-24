// What the generic form needs from the server for one record (DIRECTRICES 1.6): its sections
// (all, or some by title for a partial form), the fields with labels in the active language, the
// stored values and the formatted read-only values. Shared by the record page and the pages that
// show part of a model (Settings sections).
import "server-only";

import { formatValue } from "@/core/fields/registry";
import type { ClientField } from "@/core/fields/client";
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
  } = {},
): RecordFormData {
  const relationTitles = options.relationTitles ?? new Map<string, string>();
  const formatContext = { ...context, relationTitles };
  const chosen = schema.form.filter(
    (section) => !options.sections || options.sections.includes(section.title),
  );
  const fields = Object.fromEntries(
    schema.fields.map((field) => [
      field.key,
      toClientField(
        field,
        context,
        field.type === "relation" && relationTitles.size > 0
          ? [...relationTitles].map(([value, label]) => ({ value, label }))
          : undefined,
      ),
    ]),
  );
  const displays = Object.fromEntries(
    schema.fields.map((field) => [
      field.key,
      formatValue(field, record.values[field.key], formatContext),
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
