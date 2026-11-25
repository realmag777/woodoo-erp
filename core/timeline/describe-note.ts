// A note's columns in words, for the undo preview and the audit page (DIRECTRICES 3.6, 4.1): the
// text and the deletion mark. The note's record, its mentions (ids) and bookkeeping are not shown.

/** One column of a note change: label, before → after. */
export interface NoteChangeRow {
  readonly field: string;
  readonly before: string;
  readonly after: string;
}

export interface NoteDescribeContext {
  readonly t: (key: string) => string;
  readonly formatters: { dateTime(value: string | Date): string };
}

const TEXT_MAX = 200;

function text(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.length > TEXT_MAX ? `${value.slice(0, TEXT_MAX - 1)}…` : value;
}

function time(value: unknown, context: NoteDescribeContext): string {
  return typeof value === "string" ? context.formatters.dateTime(value) : "";
}

/** The rows of a note change: its text and its deletion, when they changed. */
export function describeNoteChanges(
  changes: readonly { readonly field: string; readonly before: unknown; readonly after: unknown }[],
  context: NoteDescribeContext,
): NoteChangeRow[] {
  return changes.flatMap((change) => {
    if (change.field === "body") {
      return [
        {
          field: context.t("timeline.note.text"),
          before: text(change.before),
          after: text(change.after),
        },
      ];
    }
    if (change.field === "deleted_at") {
      return [
        {
          field: context.t("audit.deletedAt"),
          before: time(change.before, context),
          after: time(change.after, context),
        },
      ];
    }
    return [];
  });
}
