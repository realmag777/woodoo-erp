// The invoice commands (manifest `commands`): make an invoice from a sales order, and issue a draft.
// Each validates its input (Zod), checks the rights again (the services and the database) and
// answers localized text. Creating answers the new invoice's address for the page to open; issuing
// answers the number the database gave it. An issue offers no "Undo": it is final (9.2).
import "server-only";

import { z } from "zod";

import type { Actor } from "@/core/db";
import type { Engine } from "@/core/engine";
import type { ModuleCommandResult } from "@/core/modules";
import { RecordError } from "@/core/records";
import type { ViewContext } from "@/core/views/format";

import { createFromOrder, issueInvoice } from "../invoices";
import { INVOICE_PATH } from "../models";

import { command, refusal } from "./shared";

const fromOrderSchema = z.strictObject({ orderId: z.uuid() });

export async function runCreateFromOrder(
  engine: Engine,
  actor: Actor,
  context: ViewContext,
  raw: unknown,
): Promise<ModuleCommandResult> {
  const parsed = fromOrderSchema.safeParse(raw);
  if (!parsed.success) return { status: "error", message: context.t("views.errors.generic") };
  try {
    const created = await createFromOrder(engine, actor, parsed.data.orderId);
    return {
      status: "ok",
      operationId: created.operationId,
      message: context.t("invoicing.fromOrder.created"),
      data: { invoiceId: created.invoiceId, href: `${INVOICE_PATH}/${created.invoiceId}` },
    };
  } catch (error) {
    // Two people at once: the second finds the order already invoiced (unique per order).
    if (error instanceof RecordError && error.code === "conflict") {
      return { status: "error", message: context.t("invoicing.errors.orderInvoiced") };
    }
    return refusal(error, context);
  }
}

const issueSchema = z.strictObject({
  invoiceId: z.uuid(),
  expectedVersion: z
    .string()
    .regex(/^\d{1,20}$/)
    .optional(),
});

export async function runIssue(
  engine: Engine,
  actor: Actor,
  context: ViewContext,
  raw: unknown,
): Promise<ModuleCommandResult> {
  const parsed = issueSchema.safeParse(raw);
  if (!parsed.success) return { status: "error", message: context.t("views.errors.generic") };
  try {
    const issued = await issueInvoice(engine, actor, {
      invoiceId: parsed.data.invoiceId,
      ...(parsed.data.expectedVersion ? { expectedVersion: parsed.data.expectedVersion } : {}),
    });
    return {
      status: "ok",
      message: context.t("invoicing.issue.done", { number: issued.number }),
      data: { number: issued.number },
    };
  } catch (error) {
    if (error instanceof RecordError && error.code === "locked") {
      return { status: "error", message: context.t("invoicing.locks.issued") };
    }
    return refusal(error, context);
  }
}

export const createFromOrderCommand = command(runCreateFromOrder);
export const issueCommand = command(runIssue);
