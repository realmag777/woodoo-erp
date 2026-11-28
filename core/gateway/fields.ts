// The keys of a write's values that are no field of the model for this actor (MCP and REST alike):
// both gateways refuse them with the same field issues instead of dropping them, so a typo in a
// field name never looks like "nothing to change".
import "server-only";

import type { ModelSchema } from "../models/resolver";
import type { ViewContext } from "../views/format";

import { ToolRefusal } from "./refusal";

/** At most this many keys are named in one refusal. */
const MAX_ISSUES = 50;

/** One issue per unknown key (none when every key is a field the actor sees). */
export function unknownFieldIssues(
  schema: ModelSchema,
  values: Readonly<Record<string, unknown>>,
  context: ViewContext,
): { field: string; message: string }[] {
  return Object.keys(values)
    .filter((key) => !schema.field(key))
    .slice(0, MAX_ISSUES)
    .map((field) => ({ field, message: context.t("validation.notWritable") }));
}

/** The refusal of a write naming unknown keys, or null when there are none. */
export function unknownFieldsRefusal(
  schema: ModelSchema,
  values: Readonly<Record<string, unknown>>,
  context: ViewContext,
): ToolRefusal | null {
  const issues = unknownFieldIssues(schema, values, context);
  if (issues.length === 0) return null;
  return new ToolRefusal(
    "validation_failed",
    context.t("errors.records.invalid", { subject: schema.subject }),
    issues,
  );
}
