// Custom field definition changes for people (DIRECTRICES 4.1, 4.4): the columns of a
// definition change (preview, undo preview) as labelled, localized text. Used by the Settings
// page and by the generic undo dialog for operations on `core.custom_field`.
import "server-only";

import type { FieldChange } from "../changes/types";
import type { LabelSource } from "../fields/types";
import type { ViewContext } from "../views/format";

import type { CustomFieldOption, LocalizedText } from "./types";

export interface DefinitionChangeView {
  readonly field: string;
  readonly before: string;
  readonly after: string;
}

const EMPTY = "—";

function text(value: unknown, context: ViewContext): string {
  if (value === null || value === undefined) return EMPTY;
  if (typeof value === "boolean") return value ? context.yes : context.no;
  if (Array.isArray(value)) return value.length > 0 ? value.map(String).join(", ") : EMPTY;
  return String(value) || EMPTY;
}

/** One column of a definition, as people read it in the active language. */
export function describeColumn(column: string, value: unknown, context: ViewContext): string {
  switch (column) {
    case "labels":
    case "help": {
      const shown = value && typeof value === "object" ? (value as LocalizedText) : {};
      return Object.keys(shown).length > 0 ? context.label(shown as LabelSource) : EMPTY;
    }
    case "options": {
      const options = Array.isArray(value) ? (value as CustomFieldOption[]) : [];
      return options.length > 0
        ? options.map((option) => context.label(option.labels as LabelSource)).join(", ")
        : EMPTY;
    }
    case "type":
      return typeof value === "string" ? context.t(`customFields.types.${value}`) : EMPTY;
    case "position":
      return typeof value === "number" ? context.formatters.number(value + 1) : EMPTY;
    case "archived_at":
    case "deleted_at":
      return typeof value === "string" ? context.formatters.dateTime(value) : EMPTY;
    default:
      return text(value, context);
  }
}

/** The changes of a definition record, column by column, labelled. */
export function describeDefinitionChanges(
  changes: readonly FieldChange[],
  context: ViewContext,
): DefinitionChangeView[] {
  return changes.flatMap((change) => {
    // The model is named by the page or dialog around the changes.
    if (change.field === "subject") return [];
    // A new field lists what it is made of; empty optional parts say nothing.
    if (change.before === null && (change.after === null || change.after === false)) return [];
    return [
      {
        field: context.t(`customFields.columns.${change.field}`),
        before: describeColumn(change.field, change.before, context),
        after: describeColumn(change.field, change.after, context),
      },
    ];
  });
}
