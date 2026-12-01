// Lines of a draft invoice (docs/design.md 11.4 line editors), written only here (the line model is
// `serviceWrites`). A save computes the line's amounts with the sales module's totals (integer
// cents, rounding half up, discount before tax — shared through its public API) from the figures
// the person gave and one of the company's tax rates, then writes through the record service: one
// operation each, audited, undoable while the invoice stays a draft. Lines of a manual invoice are
// free text; lines copied from an order keep their product. The database's guard refuses any line
// change once the invoice is issued. A rectifying line that takes the last of its original line
// takes exactly the net and tax still left of it (round 1: never a cent more than the original).
import "server-only";

import { withActor, type Actor, type Tx } from "@/core/db";
import type { Engine } from "@/core/engine";
import { requirePermission } from "@/core/permissions/can";
import { RecordError, type FieldIssue } from "@/core/records";
import { FiguresError } from "@/modules/sales/api";

import { isUuid, readInvoice, readTaxRates, unrectified, type InvoiceHead } from "./invoices";
import { rectifyingAmounts, type LineRemainder } from "./lib/amounts";
import { isDraft } from "./lib/status";
import { INVOICE_LINE_SUBJECT, INVOICE_SUBJECT } from "./models";

export interface LineInput {
  readonly invoiceId: string;
  /** Absent: a new line. */
  readonly lineId?: string;
  /** The line's version the person saw (an edit). */
  readonly expectedVersion?: string;
  readonly description: string;
  /** Thousandths; negative on a rectifying invoice, positive on any other. */
  readonly quantity: number;
  /** Cents. */
  readonly unitPrice: number;
  /** Hundredths of a percent. */
  readonly discount: number;
  /** One of the company's rates; null: the company's default. */
  readonly taxRateId: string | null;
}

function invalid(issues: readonly FieldIssue[]): RecordError {
  return new RecordError("invalid", { subject: INVOICE_LINE_SUBJECT }, { issues });
}

const figureFields = {
  quantity: "quantity",
  price: "unit_price",
  discount: "discount",
  rate: "tax_rate",
  amountTooLarge: "unit_price",
} as const;

/** The invoice of a line edit, as the actor reads it, still a draft. */
async function draftInvoice(tx: Tx, invoiceId: string): Promise<InvoiceHead> {
  const invoice = await readInvoice(tx, invoiceId);
  if (!invoice) throw new RecordError("not_found", { subject: INVOICE_SUBJECT });
  if (!isDraft(invoice.status)) {
    throw invalid([{ field: "invoice", messageKey: "invoicing.errors.linesLocked" }]);
  }
  return invoice;
}

/** The original line a rectifying line corrects, with what is still not rectified of it. */
async function sourceOf(
  tx: Tx,
  sourceLineId: string,
): Promise<{
  productId: string | null;
  unitPrice: number;
  discount: number;
  rateBp: number;
  remainder: LineRemainder;
} | null> {
  const [row] = await tx<
    {
      id: string;
      product_id: string | null;
      quantity: string;
      unit_price: string;
      discount: string;
      tax_rate_bp: number;
      amount_net: string;
      amount_tax: string;
    }[]
  >`
    select id::text, product_id::text, quantity::text, unit_price::text, discount::text,
      tax_rate_bp, amount_net::text, amount_tax::text
    from app.invoicing_invoice_lines where id = ${sourceLineId}::uuid
  `;
  if (!row) return null;
  const line = {
    id: row.id,
    quantity: Math.round(Number(row.quantity) * 1000),
    net: Number(row.amount_net),
    tax: Number(row.amount_tax),
  };
  const remainder = (await unrectified(tx, [line])).get(line.id);
  if (!remainder) return null;
  return {
    productId: row.product_id,
    unitPrice: Number(row.unit_price),
    discount: Math.round(Number(row.discount) * 100),
    rateBp: row.tax_rate_bp,
    remainder,
  };
}

/** Adds a line to a draft invoice, or changes one of its lines. One operation, undoable. */
export async function saveLine(
  engine: Engine,
  actor: Actor,
  input: LineInput,
): Promise<{ operationId: string | null; lineId: string }> {
  await requirePermission(actor, INVOICE_LINE_SUBJECT, "write");
  const description = input.description.trim();
  if (description === "" || description.length > 1000) {
    throw invalid([{ field: "description", messageKey: "invoicing.errors.description" }]);
  }
  const { invoice, rate, source } = await withActor(actor, async (tx) => {
    const found = await draftInvoice(tx, input.invoiceId);
    let source: Awaited<ReturnType<typeof sourceOf>> = null;
    if (input.lineId !== undefined) {
      const [line] = isUuid(input.lineId)
        ? await tx<{ invoice_id: string; source_line_id: string | null }[]>`
            select invoice_id::text, source_line_id::text from app.invoicing_invoice_lines
            where id = ${input.lineId}::uuid and deleted_at is null
          `
        : [];
      if (!line || line.invoice_id !== found.id) {
        throw new RecordError("not_found", { subject: INVOICE_LINE_SUBJECT });
      }
      if (line.source_line_id) source = await sourceOf(tx, line.source_line_id);
    }
    const rates = await readTaxRates(tx);
    const chosen = input.taxRateId
      ? rates.find((candidate) => candidate.id === input.taxRateId)
      : rates.find((candidate) => candidate.default);
    return { invoice: found, rate: chosen, source };
  });
  if (!rate) throw invalid([{ field: "tax_rate", messageKey: "invoicing.errors.taxRate" }]);
  // A rectifying invoice takes back: its lines are negative, every other invoice's positive.
  if (input.quantity === 0 || input.quantity < 0 !== (invoice.kind === "rectifying")) {
    throw invalid([
      {
        field: "quantity",
        messageKey:
          invoice.kind === "rectifying"
            ? "invoicing.errors.quantityNegative"
            : "invoicing.errors.quantity",
      },
    ]);
  }

  // Never more than is still not rectified of the original line, said on the line (round 2 J03).
  if (source && -input.quantity > source.remainder.quantity) {
    // With the product's unit: "Solo queda 1 ud por rectificar" (round 2, D1 review).
    const units = source.productId
      ? await engine.modules.getModuleApi("inventory").productUnits(actor, [source.productId])
      : new Map<string, string>();
    throw invalid([
      {
        field: "quantity",
        messageKey: "invoicing.errors.overRectifiedLine",
        params: {
          left: Math.max(source.remainder.quantity, 0) / 1000,
          unit: (source.productId && units.get(source.productId)) || "none",
        },
      },
    ]);
  }

  let amounts;
  try {
    amounts = rectifyingAmounts(
      {
        quantity: input.quantity,
        unitPrice: input.unitPrice,
        discount: input.discount,
        rateBp: rate.rate_bp,
      },
      source,
    );
  } catch (error) {
    if (!(error instanceof FiguresError)) throw error;
    throw invalid([
      { field: figureFields[error.problem], messageKey: `invoicing.errors.${error.problem}` },
    ]);
  }

  const values = {
    invoice: invoice.id,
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
    key:
      input.lineId === undefined
        ? "invoicing.operations.lineAdded"
        : "invoicing.operations.lineChanged",
    params: { invoice: invoice.reference },
  };
  const result =
    input.lineId === undefined
      ? await engine.records.insertInternal(actor, INVOICE_LINE_SUBJECT, { values }, { summary })
      : await engine.records.save(
          actor,
          INVOICE_LINE_SUBJECT,
          {
            id: input.lineId,
            values,
            ...(input.expectedVersion ? { expectedVersion: input.expectedVersion } : {}),
          },
          { internal: true, summary },
        );
  return { operationId: result.operationId, lineId: result.record.id };
}

/** Removes a line of a draft invoice (a soft delete). One operation, undoable. */
export async function removeLine(
  engine: Engine,
  actor: Actor,
  lineId: string,
): Promise<{ operationId: string }> {
  await requirePermission(actor, INVOICE_LINE_SUBJECT, "delete");
  const invoice = await withActor(actor, async (tx) => {
    const [line] = isUuid(lineId)
      ? await tx<{ invoice_id: string }[]>`
          select invoice_id::text from app.invoicing_invoice_lines
          where id = ${lineId}::uuid and deleted_at is null
        `
      : [];
    if (!line) throw new RecordError("not_found", { subject: INVOICE_LINE_SUBJECT });
    return draftInvoice(tx, line.invoice_id);
  });
  const result = await engine.records.remove(actor, INVOICE_LINE_SUBJECT, lineId, {
    internal: true,
    summary: { key: "invoicing.operations.lineRemoved", params: { invoice: invoice.reference } },
  });
  return { operationId: result.operationId };
}
