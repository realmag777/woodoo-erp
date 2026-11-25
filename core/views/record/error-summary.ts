// The error summary of long forms (docs/design.md 13.5): forms with more than 6 fields show, on a
// submit with errors, a callout at the top listing each error with a link to its field — after
// the browser's own check of a blocked submit and after the server's field errors alike.
//
// Focus follows design.md 13.5: it moves to the first invalid field (Base UI on a blocked
// submit, useFocusFirstInvalid after server errors), not to the summary. The summary is a
// role="alert" region, so screen readers announce it as it appears, and its links bring the
// focus to any other field in one step. One rule for every form: the person lands where they
// have to type, short forms and long ones alike.

/** A form shows the summary from this many fields on ("more than 6"). */
export const SUMMARY_MIN_FIELDS = 7;

export function needsErrorSummary(fieldCount: number): boolean {
  return fieldCount >= SUMMARY_MIN_FIELDS;
}

export interface SummaryItem {
  /** The field's key: the link target. */
  readonly key: string;
  readonly label: string;
  readonly message: string;
}

/**
 * One item per field with errors, in form order (`order`: field keys as the form shows them).
 * Errors of keys the form does not show are left out: they are not fields a link could reach
 * (a record-level refusal is the form's own message).
 */
export function summaryItems(
  order: readonly string[],
  labels: Readonly<Record<string, string>>,
  errors: Readonly<Record<string, readonly string[]>>,
): SummaryItem[] {
  const items: SummaryItem[] = [];
  for (const key of new Set(order)) {
    const messages = (errors[key] ?? []).filter((message) => message.trim() !== "");
    if (messages.length === 0) continue;
    items.push({ key, label: labels[key] ?? key, message: messages.join(" ") });
  }
  return items;
}
