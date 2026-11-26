// The lines editor's commands (manifest `commands`, run by the app's generic module command action
// after sign-in and the same-origin check): add or change a line, remove one, search products.
// Each validates its input (Zod), reads numbers in the person's language and answers localized
// text, with field errors under the dialog's inputs.
import "server-only";

import { z } from "zod";

import type { Actor } from "@/core/db";
import type { Engine } from "@/core/engine";
import { parseLocaleNumber } from "@/core/fields/input";
import type { ModuleCommandResult } from "@/core/modules";
import type { ViewContext } from "@/core/views/format";

import { removeLine, saveLine } from "../lines";
import { toUnits } from "../lib/totals";

import { command, refusal } from "./shared";

const version = z.string().regex(/^\d{1,20}$/);

const lineSchema = z.strictObject({
  orderId: z.uuid(),
  lineId: z.uuid().optional(),
  expectedVersion: version.optional(),
  productId: z.uuid().nullable(),
  description: z.string().max(2000),
  quantity: z.string().max(32),
  unitPrice: z.string().max(32),
  discount: z.string().max(32),
  taxRateId: z.string().max(40).nullable(),
});

/** The dialog's input of each field of the line model. */
const lineInputs = {
  product: "productId",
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
  if (input.description.trim() === "") fieldErrors.description = [t("sales.errors.description")];
  if (quantity === null || quantity <= 0) fieldErrors.quantity = [t("sales.errors.quantity")];
  if (unitPrice === null || unitPrice < 0) fieldErrors.unitPrice = [t("sales.errors.price")];
  if (discount === null || discount < 0 || discount > 10_000) {
    fieldErrors.discount = [t("sales.errors.discount")];
  }
  if (Object.keys(fieldErrors).length > 0 || quantity === null || unitPrice === null) {
    return { status: "error", message: t("errors.records.invalid"), fieldErrors };
  }

  try {
    const result = await saveLine(engine, actor, {
      orderId: input.orderId,
      ...(input.lineId ? { lineId: input.lineId } : {}),
      ...(input.expectedVersion ? { expectedVersion: input.expectedVersion } : {}),
      productId: input.productId,
      description: input.description,
      quantity,
      unitPrice,
      discount: discount ?? 0,
      taxRateId: input.taxRateId,
    });
    return {
      status: "ok",
      operationId: result.operationId,
      message: t(input.lineId ? "sales.lines.changed" : "sales.lines.added"),
      data: { lineId: result.lineId, version: result.version },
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
      message: context.t("sales.lines.removed"),
    };
  } catch (error) {
    return refusal(error, context);
  }
}

const searchSchema = z.strictObject({ query: z.string().max(100) });

/** Products for the line dialog's search, through inventory's public API. */
export async function runSearchProducts(
  engine: Engine,
  actor: Actor,
  context: ViewContext,
  raw: unknown,
): Promise<ModuleCommandResult> {
  const parsed = searchSchema.safeParse(raw);
  if (!parsed.success) return { status: "error", message: context.t("views.errors.generic") };
  try {
    const found = await engine.modules
      .getModuleApi("inventory")
      .searchProducts(actor, parsed.data.query, 10);
    return {
      status: "ok",
      data: {
        items: found.map((product) => ({
          id: product.id,
          sku: product.sku,
          name: product.name,
          unit: product.unit,
          kind: product.kind,
          taxRateId: product.taxRateId,
          // The price as the person types it (no grouping), and as they read it.
          price: context.formatters.number(product.salePrice / 100, {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
            useGrouping: false,
          }),
          priceText: context.formatters.money(product.salePrice),
          available:
            product.available === null
              ? null
              : context.formatters.number(Number(product.available), {
                  maximumFractionDigits: 3,
                }),
        })),
      },
    };
  } catch (error) {
    return refusal(error, context);
  }
}

export const saveLineCommand = command(runSaveLine);
export const removeLineCommand = command(runRemoveLine);
export const searchProductsCommand = command(runSearchProducts);
