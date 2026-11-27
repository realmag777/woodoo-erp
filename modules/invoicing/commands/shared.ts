// What the invoicing commands share (the same answers as the sales module's): localized answers
// for refusals, with field errors under the dialog's inputs (DIRECTRICES 2.5: never SQL or a
// stack trace).
import "server-only";

import type { Actor } from "@/core/db";
import type { Engine } from "@/core/engine";
import type { ModuleCommand, ModuleCommandResult } from "@/core/modules";
import { RecordError, type FieldIssue } from "@/core/records";
import type { ViewContext } from "@/core/views/format";
import { errorText } from "@/core/views/record-actions";

type Params = Record<string, string | number>;

/** An issue's parameters for a message (lists are not message values). */
function plain(params: FieldIssue["params"]): Params {
  return Object.fromEntries(
    Object.entries(params ?? {}).filter(([, value]) => typeof value !== "object"),
  ) as Params;
}

/** The answer for an error: the first field issue's own message, else the generic text. */
export function refusal(
  error: unknown,
  context: ViewContext,
  inputs: Readonly<Record<string, string>> = {},
): ModuleCommandResult {
  if (error instanceof RecordError && error.issues.length > 0) {
    const fieldErrors: Record<string, string[]> = {};
    for (const issue of error.issues) {
      const input = inputs[issue.field];
      const text = context.t(issue.messageKey, plain(issue.params));
      if (input) fieldErrors[input] = [...(fieldErrors[input] ?? []), text];
    }
    const first = error.issues[0];
    const message =
      Object.keys(fieldErrors).length > 0
        ? context.t("errors.records.invalid")
        : context.t(first?.messageKey ?? "errors.records.invalid", plain(first?.params));
    return {
      status: "error",
      message,
      ...(Object.keys(fieldErrors).length > 0 ? { fieldErrors } : {}),
    };
  }
  return { status: "error", message: errorText(error, context) };
}

/** A command of this module from its typed implementation. */
export function command(
  run: (
    engine: Engine,
    actor: Actor,
    context: ViewContext,
    raw: unknown,
  ) => Promise<ModuleCommandResult>,
): ModuleCommand {
  return {
    run: ({ engine, actor, context }, input) =>
      run(engine as Engine, actor as Actor, context as ViewContext, input),
  };
}
