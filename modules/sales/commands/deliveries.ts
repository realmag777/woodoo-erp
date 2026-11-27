// The delivery notes' commands (manifest `commands`): make a note from an order with the
// quantities typed in the dialog (in the person's language), validate it, cancel a draft. Each
// validates its input (Zod) and answers localized text, field errors under each line's input.
import "server-only";

import { z } from "zod";

import type { Actor } from "@/core/db";
import type { Engine } from "@/core/engine";
import { parseLocaleNumber } from "@/core/fields/input";
import type { ModuleCommandResult } from "@/core/modules";
import { RecordError } from "@/core/records";
import type { ViewContext } from "@/core/views/format";

import { cancelDelivery, createDelivery, validateDelivery } from "../deliveries";
import { toUnits } from "../lib/totals";

import { command, refusal } from "./shared";

const createSchema = z.strictObject({
  orderId: z.uuid(),
  lines: z.array(z.strictObject({ orderLineId: z.uuid(), quantity: z.string().max(32) })).max(500),
});

export async function runCreateDelivery(
  engine: Engine,
  actor: Actor,
  context: ViewContext,
  raw: unknown,
): Promise<ModuleCommandResult> {
  const { t } = context;
  const parsed = createSchema.safeParse(raw);
  if (!parsed.success) return { status: "error", message: t("views.errors.generic") };
  const fieldErrors: Record<string, string[]> = {};
  const lines: { orderLineId: string; quantity: number }[] = [];
  for (const line of parsed.data.lines) {
    const text = line.quantity.trim();
    const value = text === "" ? 0 : parseLocaleNumber(text, context.locale);
    const quantity = value === null ? null : toUnits(value, 3);
    if (quantity === null || quantity < 0) {
      fieldErrors[line.orderLineId] = [t("sales.errors.quantity")];
    } else {
      lines.push({ orderLineId: line.orderLineId, quantity });
    }
  }
  if (Object.keys(fieldErrors).length > 0) {
    return { status: "error", message: t("errors.records.invalid"), fieldErrors };
  }
  try {
    const created = await createDelivery(engine, actor, { orderId: parsed.data.orderId, lines });
    return {
      status: "ok",
      operationId: created.operationId,
      message: t("sales.deliveries.created", { delivery: created.number }),
      data: { deliveryId: created.deliveryId, number: created.number },
    };
  } catch (error) {
    // Issues name the order line (its input) or the whole dialog.
    if (error instanceof RecordError && error.issues.length > 0) {
      const ids = new Set(parsed.data.lines.map((line) => line.orderLineId));
      const inputs = Object.fromEntries(
        error.issues
          .filter((issue) => ids.has(issue.field))
          .map((issue) => [issue.field, issue.field]),
      );
      return refusal(error, context, inputs);
    }
    return refusal(error, context);
  }
}

const transitionSchema = z.strictObject({
  deliveryId: z.uuid(),
  expectedVersion: z
    .string()
    .regex(/^\d{1,20}$/)
    .optional(),
});

async function transition(
  run: typeof validateDelivery,
  done: string,
  engine: Engine,
  actor: Actor,
  context: ViewContext,
  raw: unknown,
): Promise<ModuleCommandResult> {
  const parsed = transitionSchema.safeParse(raw);
  if (!parsed.success) return { status: "error", message: context.t("views.errors.generic") };
  try {
    const result = await run(engine, actor, {
      deliveryId: parsed.data.deliveryId,
      ...(parsed.data.expectedVersion ? { expectedVersion: parsed.data.expectedVersion } : {}),
    });
    return {
      status: "ok",
      operationId: result.operationId,
      message: context.t(done, { delivery: result.number }),
    };
  } catch (error) {
    return refusal(error, context);
  }
}

export const createDeliveryCommand = command(runCreateDelivery);
export const validateDeliveryCommand = command((engine, actor, context, raw) =>
  transition(validateDelivery, "sales.deliveries.validatedDone", engine, actor, context, raw),
);
export const cancelDeliveryCommand = command((engine, actor, context, raw) =>
  transition(cancelDelivery, "sales.deliveries.cancelledDone", engine, actor, context, raw),
);
