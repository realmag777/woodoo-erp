// The payment and rectification commands (manifest `commands`): register a payment of an issued
// invoice, or a refund to the customer (amount typed in the person's language) and make a rectifying invoice with its reason.
// Each validates its input (Zod), checks the rights again (the services and the database) and
// answers localized text, with field errors under the dialog's inputs.
import "server-only";

import { z } from "zod";

import type { Actor } from "@/core/db";
import type { Engine } from "@/core/engine";
import { parseLocaleNumber } from "@/core/fields/input";
import type { ModuleCommandResult } from "@/core/modules";
import type { ViewContext } from "@/core/views/format";
import { toUnits } from "@/modules/sales/api";

import { createRectifying } from "../invoices";
import { paymentKinds, paymentMethods } from "../lib/status";
import { INVOICE_PATH } from "../models";
import { registerPayment } from "../payments";

import { command, refusal } from "./shared";

const paymentSchema = z.strictObject({
  invoiceId: z.uuid(),
  date: z.iso.date(),
  amount: z.string().max(32),
  method: z.enum(paymentMethods),
  reference: z.string().max(200),
  kind: z.enum(paymentKinds).default("payment"),
});

/** The dialog's input of each field of the payment model. */
const paymentInputs = { amount: "amount", payment_date: "date", reference: "reference" } as const;

export async function runRegisterPayment(
  engine: Engine,
  actor: Actor,
  context: ViewContext,
  raw: unknown,
): Promise<ModuleCommandResult> {
  const { t } = context;
  const parsed = paymentSchema.safeParse(raw);
  if (!parsed.success) return { status: "error", message: t("views.errors.generic") };
  const input = parsed.data;
  const value = parseLocaleNumber(input.amount.trim(), context.locale);
  const amount = value === null ? null : toUnits(value, 2);
  if (amount === null || amount <= 0) {
    return {
      status: "error",
      message: t("errors.records.invalid"),
      fieldErrors: { amount: [t("invoicing.errors.paymentAmount")] },
    };
  }
  if (input.reference.trim().length > 100) {
    return {
      status: "error",
      message: t("errors.records.invalid"),
      fieldErrors: { reference: [t("invoicing.errors.paymentReference")] },
    };
  }
  try {
    const result = await registerPayment(engine, actor, {
      invoiceId: input.invoiceId,
      date: input.date,
      amount,
      method: input.method,
      reference: input.reference,
      kind: input.kind,
    });
    return {
      status: "ok",
      operationId: result.operationId,
      message: t(
        input.kind === "refund"
          ? "invoicing.payments.refundRegistered"
          : "invoicing.payments.registered",
      ),
    };
  } catch (error) {
    return refusal(error, context, paymentInputs);
  }
}

const rectifySchema = z.strictObject({ invoiceId: z.uuid(), reason: z.string().max(1000) });

export async function runCreateRectifying(
  engine: Engine,
  actor: Actor,
  context: ViewContext,
  raw: unknown,
): Promise<ModuleCommandResult> {
  const parsed = rectifySchema.safeParse(raw);
  if (!parsed.success) return { status: "error", message: context.t("views.errors.generic") };
  try {
    const created = await createRectifying(engine, actor, parsed.data);
    return {
      status: "ok",
      operationId: created.operationId,
      message: context.t("invoicing.rectify.created"),
      data: { invoiceId: created.invoiceId, href: `${INVOICE_PATH}/${created.invoiceId}` },
    };
  } catch (error) {
    return refusal(error, context, { rectify_reason: "reason" });
  }
}

export const registerPaymentCommand = command(runRegisterPayment);
export const createRectifyingCommand = command(runCreateRectifying);
