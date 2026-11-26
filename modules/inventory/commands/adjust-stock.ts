// The command "Ajuste de stock" (manifest `commands.adjustStock`, run by the app's generic module
// command action after sign-in and the same-origin check): validates the dialog's input (Zod),
// reads the quantity in the person's language, and adjusts through the stock service — one
// operation, undoable. Answers localized text, with field errors under the dialog's fields.
import "server-only";

import { z } from "zod";

import type { Actor } from "@/core/db";
import type { Engine } from "@/core/engine";
import { parseLocaleNumber } from "@/core/fields/input";
import type { ModuleCommand, ModuleCommandResult } from "@/core/modules";
import { RecordError } from "@/core/records";
import type { ViewContext } from "@/core/views/format";
import { errorText } from "@/core/views/record-actions";

import { toThousandths } from "../moves";
import { adjustStock } from "../stock";

const inputSchema = z.strictObject({
  productId: z.uuid(),
  mode: z.enum(["set", "delta"]),
  quantity: z.string().max(32),
  reason: z.string().max(2000),
  expectedVersion: z.string().regex(/^\d{1,20}$/),
});

/** Fields of the dialog an issue of the stock service belongs to. */
const dialogFields = new Set(["quantity", "reason"]);

export async function runAdjustStock(
  engine: Engine,
  actor: Actor,
  context: ViewContext,
  raw: unknown,
): Promise<ModuleCommandResult> {
  const { t } = context;
  const parsed = inputSchema.safeParse(raw);
  if (!parsed.success) return { status: "error", message: t("views.errors.generic") };
  const input = parsed.data;

  const fieldErrors: Record<string, string[]> = {};
  const number = parseLocaleNumber(input.quantity.trim(), context.locale);
  const quantity = number === null ? null : toThousandths(number);
  if (input.quantity.trim() === "") fieldErrors.quantity = [t("inventory.adjust.errors.quantity")];
  else if (quantity === null) fieldErrors.quantity = [t("inventory.adjust.errors.quantity")];
  else if (input.mode === "set" && quantity < 0) {
    fieldErrors.quantity = [t("inventory.adjust.errors.negative")];
  }
  if (input.reason.trim() === "") fieldErrors.reason = [t("inventory.adjust.errors.reason")];
  else if (input.reason.trim().length > 500) {
    fieldErrors.reason = [t("inventory.adjust.errors.reasonLong")];
  }
  if (Object.keys(fieldErrors).length > 0 || quantity === null) {
    return { status: "error", message: t("errors.records.invalid"), fieldErrors };
  }

  try {
    const result = await adjustStock(engine, actor, {
      productId: input.productId,
      mode: input.mode,
      quantity,
      reason: input.reason,
      expectedVersion: input.expectedVersion,
    });
    const unit = t(`inventory.units.${result.unit}`);
    return {
      status: "ok",
      operationId: result.operationId,
      data: { version: result.version },
      message: t("inventory.adjust.done", {
        from: context.formatters.number(result.from / 1000),
        to: context.formatters.number(result.to / 1000),
        unit,
      }),
    };
  } catch (error) {
    if (error instanceof RecordError && error.code === "invalid") {
      const issues = error.issues.filter((issue) => dialogFields.has(issue.field));
      if (issues.length > 0) {
        return {
          status: "error",
          message: t("errors.records.invalid"),
          fieldErrors: Object.fromEntries(
            issues.map((issue) => [issue.field, [t(issue.messageKey)]]),
          ),
        };
      }
    }
    return { status: "error", message: errorText(error, context) };
  }
}

const command: ModuleCommand = {
  run: ({ engine, actor, context }, input) =>
    runAdjustStock(engine as Engine, actor as Actor, context as ViewContext, input),
};

export default command;
