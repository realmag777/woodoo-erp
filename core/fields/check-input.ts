// Checking what a person typed into one field, before it goes to the server (docs/design.md
// 13.5): the field type's own parsing (input.ts) and rules (validate.ts) — the same the server
// applies again. Returns the rule that failed and its parameters; the browser translates them.
import type { ClientField } from "./client";
import { parseInput, UNREADABLE, type InputContext } from "./input";
import type { FieldTypeName } from "./types";
import { checkValue, issueParams, type ValidationKey } from "./validate";

export interface InputIssue {
  readonly rule: ValidationKey;
  readonly params: Readonly<Record<string, number>>;
}

/** The rule of a value that cannot be read at all, per type. */
const unreadableRule: Partial<Record<FieldTypeName, ValidationKey>> = {
  number: "invalidNumber",
  money: "invalidNumber",
  percent: "invalidNumber",
  date: "invalidDate",
  // Says the format: a phone keypad may lack "/" and ":" (round 2, C09).
  datetime: "invalidDateTime",
};

export function unreadableRuleOf(type: FieldTypeName): ValidationKey {
  return unreadableRule[type] ?? "invalid";
}

/**
 * The problem with `raw` (a control's value: text, a list of texts, a yes/no) for `field`, or
 * null when it is valid.
 */
export function inputIssue(
  field: ClientField,
  raw: unknown,
  context: InputContext,
): InputIssue | null {
  const text = Array.isArray(raw)
    ? raw.map(String)
    : raw === null || raw === undefined
      ? null
      : String(raw);
  const parsed = parseInput(field, field.type === "boolean" ? String(raw === true) : text, context);
  if (parsed === UNREADABLE) return { rule: unreadableRuleOf(field.type), params: {} };
  const result = checkValue(field, parsed);
  if (result.ok) return null;
  const rule = result.key ?? "invalid";
  return { rule, params: issueParams(field, rule) };
}

/** A field's problem in a submitted form, in form order. */
export interface FormIssue extends InputIssue {
  readonly key: string;
}

/** What a form holds for one field: its first value and all of them (FormData get / getAll). */
export interface FormValues {
  get(key: string): unknown;
  getAll(key: string): readonly unknown[];
}

/**
 * Every writable field of a form that would be refused, in the order given — what the error
 * summary lists on a blocked submit. Yes/no fields cannot be wrong.
 */
export function formIssues(
  fields: readonly ClientField[],
  values: FormValues,
  context: InputContext,
): FormIssue[] {
  const issues: FormIssue[] = [];
  for (const field of fields) {
    if (!field.writable || field.type === "boolean") continue;
    const raw =
      field.type === "multichoice"
        ? values.getAll(field.key).filter((value) => typeof value === "string")
        : values.get(field.key);
    const issue = inputIssue(
      field,
      typeof raw === "string" || Array.isArray(raw) ? raw : null,
      context,
    );
    if (issue) issues.push({ key: field.key, ...issue });
  }
  return issues;
}
