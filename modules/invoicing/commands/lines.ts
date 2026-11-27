// The lines editor's commands of a draft invoice (manifest `commands`, run by the app's generic
// module command action after sign-in and the same-origin check): add or change a line, remove
// one. Each validates its input (Zod), reads numbers in the person's language and answers localized
// text, with field errors under the dialog's inputs.
import "server-only";

import { z } from "zod";

import type { Actor } from "@/core/db";
import type { Engine } from "@/core/engine";
import { parseLocaleNumber } from "@/core/fields/input";
import type { ModuleCommandResult } from "@/core/modules";
import type { ViewContext } from "@/core/views/format";
import { toUnits } from "@/modules/sales/api";

import { removeLine, saveLine } from "../lines";

import { command, refusal } from "./shared";

const lineSchema = z.strictObject({
  invoiceId: z.uuid(),
  lineId: z.uuid().optional(),
  expectedVersion: z
    .string()
    .regex(/^\d{1,20}$/)
    .optional(),
  description: z.string().max(2000),
  quantity: z.string().max(32),
  unitPrice: z.string().max(32),
  discount: z.string().max(32),
  taxRateId: z.string().max(40).nullable(),
});

/** The dialog's input of each field of the line model. */
const lineInputs = {
  description: "description",
  quantity: "quantity",
  unit_price: "unitPrice",
  discount: "discount",
  tax_rate: "taxRateId",
} as const;

/** A decimal typed in the person's language, in units of 1 / 10^scale; null if unreadable. */
function readUnits(text: string, scale: number, locale: string): number | null {
  const value = parseLocaleNumber(text.trim(), locale);
  return value === null ? null : toUnits(value, scale);
}

export async function runSaveLine(
  engine: Engine,
  actor: Actor,
  context: ViewContext,
  raw: unknown,
): Promise<ModuleCommandResult> {
  const { t } = context;
  const parsed = lineSchema.safeParse(raw);
  if (!parsed.success) return { status: "error", message: t("views.errors.generic") };
  const input = parsed.data;

  const fieldErrors: Record<string, string[]> = {};
  const quantity = readUnits(input.quantity, 3, context.locale);
  const unitPrice = readUnits(input.unitPrice, 2, context.locale);
  const discount = input.discount.trim() === "" ? 0 : readUnits(input.discount, 2, context.locale);
  if (input.description.trim() === "") {
    fieldErrors.description = [t("invoicing.errors.description")];
  }
  // The sign is the invoice's (negative on a rectifying one): checked by the service.
  if (quantity === null || quantity === 0) fieldErrors.quantity = [t("invoicing.errors.quantity")];
  if (unitPrice === null || unitPrice < 0) fieldErrors.unitPrice = [t("invoicing.errors.price")];
  if (discount === null || discount < 0 || discount > 10_000) {
    fieldErrors.discount = [t("invoicing.errors.discount")];
  }
  if (Object.keys(fieldErrors).length > 0 || quantity === null || unitPrice === null) {
    return { status: "error", message: t("errors.records.invalid"), fieldErrors };
  }

  try {
    const result = await saveLine(engine, actor, {
      invoiceId: input.invoiceId,
      ...(input.lineId ? { lineId: input.lineId } : {}),
      ...(input.expectedVersion ? { expectedVersion: input.expectedVersion } : {}),
      description: input.description,
      quantity,
      unitPrice,
      discount: discount ?? 0,
      taxRateId: input.taxRateId,
    });
    return {
      status: "ok",
      operationId: result.operationId,
      message: t(input.lineId ? "invoicing.lines.changed" : "invoicing.lines.added"),
      data: { lineId: result.lineId },
    };
  } catch (error) {
    return refusal(error, context, lineInputs);
  }
}

const removeSchema = z.strictObject({ lineId: z.uuid() });

export async function runRemoveLine(
  engine: Engine,
  actor: Actor,
  context: ViewContext,
  raw: unknown,
): Promise<ModuleCommandResult> {
  const parsed = removeSchema.safeParse(raw);
  if (!parsed.success) return { status: "error", message: context.t("views.errors.generic") };
  try {
    const result = await removeLine(engine, actor, parsed.data.lineId);
    return {
      status: "ok",
      operationId: result.operationId,
      message: context.t("invoicing.lines.removed"),
    };
  } catch (error) {
    return refusal(error, context);
  }
}

export const saveLineCommand = command(runSaveLine);
export const removeLineCommand = command(runRemoveLine);
