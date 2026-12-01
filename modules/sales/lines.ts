// Lines of an order (SPEC "Ventas", docs/design.md 11.4 line editors): read for the record page,
// and written only here (the line model is `serviceWrites`). A save computes the line's amounts
// with the module's totals (integer cents, rounding half up, discount before tax) from the
// figures the person gave, the product (inventory's public API) and the company's tax rate, then
// writes through the record service — one operation each, audited, undoable. Lines change only
// while the order is a draft or sent; the database's guard keeps the same rule.
import "server-only";

import { withActor, type Actor, type Tx } from "@/core/db";
import type { Engine } from "@/core/engine";
import { requirePermission } from "@/core/permissions/can";
import { RecordError, type FieldIssue } from "@/core/records";
import type { TaxRate } from "@/core/settings/rules";

import { linesEditable } from "./lib/status";
import { FiguresError, lineAmounts, type AmountLine } from "./lib/totals";
import { LINE_SUBJECT, ORDER_SUBJECT } from "./models";
import { readOrder, type OrderHead } from "./orders";

export interface LineRow extends AmountLine {
  readonly id: string;
  readonly version: string;
  readonly productId: string | null;
  readonly description: string;
  /** Thousandths. */
  readonly quantity: number;
  /** Cents. */
  readonly unitPrice: number;
  /** Hundredths of a percent. */
  readonly discount: number;
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const units = (text: string, factor: number) => Math.round(Number(text) * factor);

/** The active lines of an order, in their order on the document, as the actor reads them. */
export async function readLines(tx: Tx, orderId: string): Promise<LineRow[]> {
  if (!uuidPattern.test(orderId)) return [];
  const rows = await tx<
    {
      id: string;
      version: string;
      product_id: string | null;
      description: string;
      quantity: string;
      unit_price: string;
      discount: string;
      tax_rate_id: string;
      tax_rate_bp: number;
      amount_net: string;
      amount_tax: string;
    }[]
  >`
    select id::text, ((extract(epoch from updated_at) * 1000000)::bigint)::text as version,
      product_id::text, description, quantity::text, unit_price::text, discount::text,
      tax_rate_id, tax_rate_bp, amount_net::text, amount_tax::text
    from app.sales_order_lines
    where order_id = ${orderId}::uuid and deleted_at is null
    order by position, created_at, id
  `;
  return rows.map((row) => ({
    id: row.id,
    version: row.version,
    productId: row.product_id,
    description: row.description,
    quantity: units(row.quantity, 1000),
    unitPrice: Number(row.unit_price),
    discount: units(row.discount, 100),
    rateId: row.tax_rate_id,
    rateBp: row.tax_rate_bp,
    net: Number(row.amount_net),
    tax: Number(row.amount_tax),
  }));
}

/** What validated delivery notes delivered of each line of an order (thousandths). */
export async function deliveredQuantities(tx: Tx, orderId: string): Promise<Map<string, number>> {
  if (!uuidPattern.test(orderId)) return new Map();
  const rows = await tx<{ id: string; delivered: string }[]>`
    select id::text, app.sales_order_line_delivered(id)::text as delivered
    from app.sales_order_lines
    where order_id = ${orderId}::uuid and deleted_at is null
  `;
  return new Map(rows.map((row) => [row.id, units(row.delivered, 1000)]));
}

/** The company's tax rates (every signed-in actor reads them). */
export async function readTaxRates(tx: Tx): Promise<TaxRate[]> {
  const [row] = await tx<{ rates: TaxRate[] | null }[]>`
    select tax_rates as rates from app.core_settings where singleton
  `;
  return row?.rates ?? [];
}

export interface LineInput {
  readonly orderId: string;
  /** Absent: a new line. */
  readonly lineId?: string;
  /** The line's version the person saw (an edit). */
  readonly expectedVersion?: string;
  /** A product of the catalogue, or null for a free-text line. */
  readonly productId: string | null;
  readonly description: string;
  /** Thousandths. */
  readonly quantity: number;
  /** Cents. */
  readonly unitPrice: number;
  /** Hundredths of a percent. */
  readonly discount: number;
  /** One of the company's rates; null: the product's, else the company's default. */
  readonly taxRateId: string | null;
}

function invalid(issues: readonly FieldIssue[]): RecordError {
  return new RecordError("invalid", { subject: LINE_SUBJECT }, { issues });
}

const figureFields = {
  quantity: "quantity",
  price: "unit_price",
  discount: "discount",
  rate: "tax_rate",
  amountTooLarge: "unit_price",
} as const;

/** The order of a line edit, as the actor reads it, still taking line changes. */
async function editableOrder(tx: Tx, orderId: string): Promise<OrderHead> {
  const order = await readOrder(tx, orderId);
  if (!order) throw new RecordError("not_found", { subject: ORDER_SUBJECT });
  if (!linesEditable(order.status)) {
    throw invalid([{ field: "order", messageKey: "sales.errors.linesLocked" }]);
  }
  return order;
}

/** Adds a line to an order, or changes one of its lines. One operation, undoable. */
export async function saveLine(
  engine: Engine,
  actor: Actor,
  input: LineInput,
): Promise<{ operationId: string | null; lineId: string; version: string | null }> {
  await requirePermission(actor, LINE_SUBJECT, "write");
  const description = input.description.trim();
  if (description === "" || description.length > 1000) {
    throw invalid([{ field: "description", messageKey: "sales.errors.description" }]);
  }
  const product =
    input.productId === null
      ? null
      : await engine.modules.getModuleApi("inventory").getProductForLine(actor, input.productId);
  if (input.productId !== null && (!product || !product.active)) {
    throw invalid([{ field: "product", messageKey: "sales.errors.productInactive" }]);
  }
  // A product counted in pieces is sold in pieces (user testing P01).
  if (product && product.unit === "ud" && input.quantity % 1000 !== 0) {
    throw invalid([{ field: "quantity", messageKey: "sales.errors.wholeUnits" }]);
  }

  const { order, rate } = await withActor(actor, async (tx) => {
    const found = await editableOrder(tx, input.orderId);
    if (input.lineId !== undefined) {
      const [line] = await tx<{ order_id: string }[]>`
        select order_id::text from app.sales_order_lines
        where id = ${input.lineId}::uuid and deleted_at is null
      `;
      if (!line || line.order_id !== found.id) {
        throw new RecordError("not_found", { subject: LINE_SUBJECT });
      }
    }
    const rates = await readTaxRates(tx);
    const wanted = input.taxRateId ?? product?.taxRateId ?? null;
    const chosen = wanted
      ? rates.find((candidate) => candidate.id === wanted)
      : rates.find((candidate) => candidate.default);
    return { order: found, rate: chosen };
  });
  if (!rate) throw invalid([{ field: "tax_rate", messageKey: "sales.errors.taxRate" }]);

  let amounts;
  try {
    amounts = lineAmounts({
      quantity: input.quantity,
      unitPrice: input.unitPrice,
      discount: input.discount,
      rateBp: rate.rate_bp,
    });
  } catch (error) {
    if (!(error instanceof FiguresError)) throw error;
    throw invalid([
      { field: figureFields[error.problem], messageKey: `sales.errors.${error.problem}` },
    ]);
  }

  const values = {
    order: order.id,
    product: product?.id ?? null,
    description,
    quantity: input.quantity / 1000,
    unit_price: input.unitPrice,
    discount: input.discount / 100,
    tax_rate: rate.id,
    tax_rate_bp: rate.rate_bp,
    amount_net: amounts.net,
    amount_tax: amounts.tax,
  };
  const summary = {
    key: input.lineId === undefined ? "sales.operations.lineAdded" : "sales.operations.lineChanged",
    params: { order: order.number },
  };
  const result =
    input.lineId === undefined
      ? await engine.records.insertInternal(actor, LINE_SUBJECT, { values }, { summary })
      : await engine.records.save(
          actor,
          LINE_SUBJECT,
          {
            id: input.lineId,
            values,
            ...(input.expectedVersion ? { expectedVersion: input.expectedVersion } : {}),
          },
          { internal: true, summary },
        );
  return {
    operationId: result.operationId,
    lineId: result.record.id,
    version: result.record.version ?? null,
  };
}

/** Removes a line (a soft delete). One operation, undoable. */
export async function removeLine(
  engine: Engine,
  actor: Actor,
  lineId: string,
): Promise<{ operationId: string }> {
  await requirePermission(actor, LINE_SUBJECT, "delete");
  const order = await withActor(actor, async (tx) => {
    const [line] = uuidPattern.test(lineId)
      ? await tx<{ order_id: string }[]>`
          select order_id::text from app.sales_order_lines
          where id = ${lineId}::uuid and deleted_at is null
        `
      : [];
    if (!line) throw new RecordError("not_found", { subject: LINE_SUBJECT });
    return editableOrder(tx, line.order_id);
  });
  const result = await engine.records.remove(actor, LINE_SUBJECT, lineId, {
    internal: true,
    summary: { key: "sales.operations.lineRemoved", params: { order: order.number } },
  });
  return { operationId: result.operationId };
}
