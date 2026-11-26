// The order's status actions (manifest `commands`): Mark as sent, the preview of Confirm (with the
// stock impact) and its apply (token + exact count), and Cancel. Each validates its input (Zod)
// and answers localized text; every write is one operation with an "Undo" toast.
import "server-only";

import { z } from "zod";

import type { Actor } from "@/core/db";
import type { Engine } from "@/core/engine";
import type { ModuleCommandResult } from "@/core/modules";
import type { ViewContext } from "@/core/views/format";

import { applyConfirm, cancelOrder, markSent, previewConfirm } from "../orders";

import { command, refusal } from "./shared";

const transitionSchema = z.strictObject({
  orderId: z.uuid(),
  expectedVersion: z
    .string()
    .regex(/^\d{1,20}$/)
    .optional(),
});

type Transition = typeof markSent;

async function transition(
  run: Transition,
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
      orderId: parsed.data.orderId,
      ...(parsed.data.expectedVersion ? { expectedVersion: parsed.data.expectedVersion } : {}),
    });
    return {
      status: "ok",
      operationId: result.operationId,
      message: context.t(done, { order: result.number }),
    };
  } catch (error) {
    return refusal(error, context);
  }
}

export const markSentCommand = command((engine, actor, context, raw) =>
  transition(markSent, "sales.status.sentDone", engine, actor, context, raw),
);

export const cancelCommand = command((engine, actor, context, raw) =>
  transition(cancelOrder, "sales.status.cancelledDone", engine, actor, context, raw),
);

export async function runPreviewConfirm(
  engine: Engine,
  actor: Actor,
  context: ViewContext,
  raw: unknown,
): Promise<ModuleCommandResult> {
  const parsed = transitionSchema.safeParse(raw);
  if (!parsed.success) return { status: "error", message: context.t("views.errors.generic") };
  try {
    const preview = await previewConfirm(engine, actor, {
      orderId: parsed.data.orderId,
      ...(parsed.data.expectedVersion ? { expectedVersion: parsed.data.expectedVersion } : {}),
    });
    const excluded = preview.excluded[0];
    if (!preview.token || excluded) {
      const issue = excluded?.issues?.[0];
      return {
        status: "error",
        message: context.t(issue?.messageKey ?? excluded?.messageKey ?? "views.errors.generic"),
      };
    }
    return {
      status: "ok",
      data: {
        token: preview.token,
        count: preview.count,
        number: preview.number,
        changed: preview.items.some((item) => item.changedSinceLoaded === true),
        effects: preview.sideEffects.map((effect) => ({
          text: context.t(effect.messageKey, { ...effect.params }),
          negative: effect.messageKey === "sales.confirm.stockNegative",
        })),
      },
    };
  } catch (error) {
    return refusal(error, context);
  }
}

const applySchema = z.strictObject({
  token: z.string().min(1).max(200),
  count: z.number().int().min(1).max(1),
  number: z.string().max(20),
});

export async function runConfirm(
  engine: Engine,
  actor: Actor,
  context: ViewContext,
  raw: unknown,
): Promise<ModuleCommandResult> {
  const parsed = applySchema.safeParse(raw);
  if (!parsed.success) return { status: "error", message: context.t("views.errors.generic") };
  try {
    const result = await applyConfirm(engine, actor, parsed.data.token, parsed.data.count);
    if (result.status !== "applied") {
      return { status: "error", message: context.t("sales.status.confirmFailed") };
    }
    return {
      status: "ok",
      operationId: result.operationId,
      message: context.t("sales.status.confirmedDone", { order: parsed.data.number }),
    };
  } catch (error) {
    return refusal(error, context);
  }
}

export const previewConfirmCommand = command(runPreviewConfirm);
export const confirmCommand = command(runConfirm);
