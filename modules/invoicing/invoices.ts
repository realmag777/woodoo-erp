// Invoices of the invoicing module (SPEC "Facturación"): reads for the record page, the invoice made
// from a sales order (all its lines, through the sales module's public API, one invoice per order)
// and the issue — one save of the status through the record service, where the database numbers
// the invoice from its series' counter, dates it and snapshots the customer's tax data in the same
// transaction (DIRECTRICES 9.2, 9.3). Issuing needs the `invoicing_issue` capability, checked here
// first and again by the database. Each write is one operation, audited; an issue is never undone.
import "server-only";

import { randomUUID } from "node:crypto";

import type { PreviewResult } from "@/core/changes";
import { withActor, type Actor, type Tx } from "@/core/db";
import type { Engine } from "@/core/engine";
import { requirePermission } from "@/core/permissions/can";
import { RecordError } from "@/core/records";
import type { TaxRate } from "@/core/settings/rules";
import { FiguresError, lineAmounts, toUnits } from "@/modules/sales/api";

import {
  isInvoiceState,
  isInvoiceStatus,
  type InvoiceKind,
  type InvoiceState,
  type InvoiceStatus,
} from "./lib/status";
import { signedAmounts } from "./lib/amounts";
import { INVOICE_LINE_SUBJECT, INVOICE_SUBJECT } from "./models";

export const ISSUE_CAPABILITY = "invoicing_issue";

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const units = (text: string, factor: number) => Math.round(Number(text) * factor);

export const isUuid = (value: string) => uuidPattern.test(value);

export interface InvoiceHead {
  readonly id: string;
  /** The number once issued; a short neutral reference while a draft. */
  readonly reference: string;
  readonly number: string | null;
  readonly status: InvoiceStatus;
  /** What people see: paid and overdue are computed (app.invoicing_state). */
  readonly state: InvoiceState;
  readonly kind: InvoiceKind;
  readonly customerId: string;
  readonly customerName: string;
  readonly orderId: string | null;
  /** A rectifying invoice: the invoice it corrects, and why. */
  readonly rectifiesId: string | null;
  readonly rectifiesReference: string | null;
  readonly rectifyReason: string | null;
  /** The rectifying invoice that corrects this one, if any (not a deleted draft). */
  readonly rectifiedById: string | null;
  readonly rectifiedByReference: string | null;
  readonly issueDate: string | null;
  readonly dueDate: string | null;
  readonly paymentTermsDays: number;
  readonly billName: string | null;
  readonly billTaxId: string | null;
  readonly billAddress: string | null;
  /** The company's tax data when it was issued (6a review); null on a draft. */
  readonly company: {
    readonly name: string;
    readonly legalName: string | null;
    readonly taxId: string | null;
    readonly address: string | null;
  } | null;
  readonly notes: string | null;
  /** The record's version (stale-write check), as the model engine computes it. */
  readonly version: string;
  /** Active lines. */
  readonly lineCount: number;
  /** Cents. */
  readonly total: number;
  readonly amountPaid: number;
  /** What is still to be paid (0 for a cancelled or rectifying invoice). */
  readonly amountDue: number;
}

/** An invoice the transaction's actor may read (not deleted), or null. */
export async function readInvoice(tx: Tx, id: string): Promise<InvoiceHead | null> {
  if (!isUuid(id)) return null;
  const [row] = await tx<
    {
      id: string;
      reference: string;
      number: string | null;
      status: string;
      state: string;
      kind: string;
      customer_id: string;
      customer_name: string | null;
      order_id: string | null;
      rectifies_id: string | null;
      rectifies_reference: string | null;
      rectify_reason: string | null;
      rectified_by_id: string | null;
      rectified_by_reference: string | null;
      issue_date: string | null;
      due_date: string | null;
      payment_terms_days: number;
      bill_name: string | null;
      bill_tax_id: string | null;
      bill_address: string | null;
      company_name: string | null;
      company_legal_name: string | null;
      company_tax_id: string | null;
      company_address: string | null;
      notes: string | null;
      version: string;
      line_count: number;
      total: string;
      paid: string;
      due: string;
    }[]
  >`
    select i.id::text, i.reference, i.number, i.status, app.invoicing_state(i.id) as state,
      i.kind, i.customer_id::text,
      coalesce(i.bill_name, app.invoicing_customer_name(i.customer_id)) as customer_name,
      i.order_id::text, i.rectifies_id::text, o.reference as rectifies_reference,
      i.rectify_reason, r.id::text as rectified_by_id, r.reference as rectified_by_reference,
      i.issue_date::text, i.due_date::text, i.payment_terms_days,
      i.bill_name, i.bill_tax_id, i.bill_address,
      i.company_name, i.company_legal_name, i.company_tax_id, i.company_address, i.notes,
      ((extract(epoch from i.updated_at) * 1000000)::bigint)::text as version,
      (select count(*)::int from app.invoicing_invoice_lines l
        where l.invoice_id = i.id and l.deleted_at is null) as line_count,
      app.invoicing_invoice_total(i.id)::text as total,
      app.invoicing_amount_paid(i.id)::text as paid,
      app.invoicing_amount_due(i.id)::text as due
    from app.invoicing_invoices i
    left join app.invoicing_invoices o on o.id = i.rectifies_id
    left join lateral (
      select x.id, x.reference from app.invoicing_invoices x
      where x.rectifies_id = i.id and x.deleted_at is null
      limit 1
    ) r on true
    where i.id = ${id}::uuid and i.deleted_at is null
  `;
  if (!row || !isInvoiceStatus(row.status) || !isInvoiceState(row.state)) return null;
  return {
    id: row.id,
    reference: row.reference,
    number: row.number,
    status: row.status,
    state: row.state,
    kind: row.kind === "rectifying" ? "rectifying" : "normal",
    customerId: row.customer_id,
    customerName: row.customer_name ?? "",
    orderId: row.order_id,
    rectifiesId: row.rectifies_id,
    rectifiesReference: row.rectifies_reference,
    rectifyReason: row.rectify_reason,
    rectifiedById: row.rectified_by_id,
    rectifiedByReference: row.rectified_by_reference,
    issueDate: row.issue_date,
    dueDate: row.due_date,
    paymentTermsDays: row.payment_terms_days,
    billName: row.bill_name,
    billTaxId: row.bill_tax_id,
    billAddress: row.bill_address,
    company: row.company_name
      ? {
          name: row.company_name,
          legalName: row.company_legal_name,
          taxId: row.company_tax_id,
          address: row.company_address,
        }
      : null,
    notes: row.notes,
    version: row.version,
    lineCount: row.line_count,
    total: Number(row.total),
    amountPaid: Number(row.paid),
    amountDue: Number(row.due),
  };
}

export interface LineRow {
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
  readonly rateId: string;
  /** Basis points. */
  readonly rateBp: number;
  readonly net: number;
  readonly tax: number;
}

/** The active lines of an invoice, in their order on the document, as the actor reads them. */
export async function readLines(tx: Tx, invoiceId: string): Promise<LineRow[]> {
  if (!isUuid(invoiceId)) return [];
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
    from app.invoicing_invoice_lines
    where invoice_id = ${invoiceId}::uuid and deleted_at is null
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

/** The company's tax rates (every signed-in actor reads them). */
export async function readTaxRates(tx: Tx): Promise<TaxRate[]> {
  const [row] = await tx<{ rates: TaxRate[] | null }[]>`
    select tax_rates as rates from app.core_settings where singleton
  `;
  return row?.rates ?? [];
}

/** The invoice of an order the actor may read (not a deleted draft), or null. */
export async function invoiceOfOrder(
  tx: Tx,
  orderId: string,
): Promise<{ id: string; reference: string; status: string } | null> {
  if (!isUuid(orderId)) return null;
  const [row] = await tx<{ id: string; reference: string; status: string }[]>`
    select id::text, reference, status from app.invoicing_invoices
    where order_id = ${orderId}::uuid and deleted_at is null
    limit 1
  `;
  return row ?? null;
}

/**
 * Whether an order has an invoice, whoever asks (a definer function: the lock holds even for
 * people who do not read invoices). Answers the filter `sales.order.locked_reason`.
 */
export async function orderLockedReason(tx: Tx, orderId: string): Promise<string | null> {
  if (!isUuid(orderId)) return null;
  const [row] = await tx<{ invoice: string | null }[]>`
    select app.invoicing_order_invoice(${orderId}::uuid) as invoice
  `;
  return row?.invoice === null || row?.invoice === undefined ? null : "invoicing.locks.order";
}

function invalid(subject: string, field: string, messageKey: string): RecordError {
  return new RecordError("invalid", { subject }, { issues: [{ field, messageKey }] });
}

/**
 * A draft invoice from a sales order: every line of the order, at its prices, discounts and rates
 * — the amounts recomputed by the same totals, so the totals per rate equal the order's. One
 * invoice per order (the database keeps it too); the order must be confirmed or (partially)
 * delivered, which the sales API checks with write on orders. One operation, undoable while the
 * invoice is a draft.
 */
export async function createFromOrder(
  engine: Engine,
  actor: Actor,
  orderId: string,
): Promise<{ operationId: string; invoiceId: string; reference: string }> {
  const { order, lines } = await invoiceDraftOf(engine, actor, orderId);

  const { operationId, result } = await engine.records.operation(
    actor,
    {
      kind: "save",
      subject: INVOICE_SUBJECT,
      summary: { key: "invoicing.operations.createdFromOrder", params: { order: order.number } },
    },
    async (context) => {
      const insert = context.insert;
      if (!insert) throw new Error("an invoice needs a write context of the core");
      // The order is not a field people write (serviceOnly in the model): the invoice row is
      // written here, inside this operation and as the actor (RLS, the guard and the audit apply).
      const [invoice] = await context.tx<{ id: string; reference: string }[]>`
        insert into app.invoicing_invoices (customer_id, order_id)
        values (${order.customerId}::uuid, ${order.id}::uuid)
        returning id::text, reference
      `;
      if (!invoice) throw new RecordError("not_found", { subject: INVOICE_SUBJECT });
      for (const values of lines) {
        await insert(INVOICE_LINE_SUBJECT, { invoice: invoice.id, ...values }, { internal: true });
      }
      return invoice;
    },
  );
  return { operationId, invoiceId: result.id, reference: result.reference };
}

/**
 * The preview of an invoice from an order (the MCP tool): the same checks and lines as
 * `createFromOrder`, as a change set of kind `invoicing_from_order` — the draft invoice and its
 * lines, linked by a chosen id — applied with the common `apply`. Issuing stays with a person.
 */
export async function previewFromOrder(
  engine: Engine,
  actor: Actor,
  orderId: string,
): Promise<{ preview: PreviewResult; invoiceId: string; order: string; lines: DraftLine[] }> {
  const { order, lines } = await invoiceDraftOf(engine, actor, orderId);
  const invoiceId = randomUUID();
  const preview = await engine.changes.previewPlan(actor, {
    kind: "invoicing_from_order",
    subject: INVOICE_SUBJECT,
    summary: { key: "invoicing.operations.createdFromOrder", params: { order: order.number } },
    requests: [
      {
        op: "create",
        subject: INVOICE_SUBJECT,
        id: invoiceId,
        values: { customer: order.customerId, order: order.id },
      },
      ...lines.map((values) => ({
        op: "create" as const,
        subject: INVOICE_LINE_SUBJECT,
        id: randomUUID(),
        values: { invoice: invoiceId, ...values },
      })),
    ],
  });
  return { preview, invoiceId, order: order.number, lines };
}

/** The values of an invoice line made from an order line (amounts in cents). */
export interface DraftLine {
  readonly order_line: string;
  readonly product: string | null;
  readonly description: string;
  readonly quantity: number;
  readonly unit_price: number;
  readonly discount: number;
  readonly tax_rate: string;
  readonly tax_rate_bp: number;
  readonly amount_net: number;
  readonly amount_tax: number;
}

/** The order to invoice and its lines' values, after every check of an invoice from an order. */
async function invoiceDraftOf(engine: Engine, actor: Actor, orderId: string) {
  await requirePermission(actor, INVOICE_SUBJECT, "write");
  await requirePermission(actor, INVOICE_LINE_SUBJECT, "write");
  const sales = engine.modules.getModuleApi("sales");
  await sales.markInvoiced(actor, orderId);
  const order = await sales.getOrderForInvoice(actor, orderId);
  if (!order) throw new RecordError("not_found", { subject: INVOICE_SUBJECT });
  if (order.lines.length === 0) throw invalid(INVOICE_SUBJECT, "order", "invoicing.errors.noLines");
  const existing = await withActor(actor, (tx) => orderLockedReason(tx, order.id));
  if (existing) throw invalid(INVOICE_SUBJECT, "order", "invoicing.errors.orderInvoiced");

  const lines = order.lines.map((line): DraftLine => {
    const quantity = toUnits(Number(line.quantity), 3);
    const discount = toUnits(Number(line.discount), 2);
    if (quantity === null || discount === null) {
      throw invalid(INVOICE_LINE_SUBJECT, "quantity", "invoicing.errors.quantity");
    }
    let amounts;
    try {
      amounts = lineAmounts({
        quantity,
        unitPrice: line.unitPrice,
        discount,
        rateBp: line.taxRateBp,
      });
    } catch (error) {
      if (!(error instanceof FiguresError)) throw error;
      throw invalid(INVOICE_LINE_SUBJECT, "values", `invoicing.errors.${error.problem}`);
    }
    return {
      order_line: line.orderLineId,
      product: line.productId,
      description: line.description,
      quantity: quantity / 1000,
      unit_price: line.unitPrice,
      discount: discount / 100,
      tax_rate: line.taxRateId,
      tax_rate_bp: line.taxRateBp,
      amount_net: amounts.net,
      amount_tax: amounts.tax,
    };
  });
  return { order, lines };
}

export interface IssueInput {
  readonly invoiceId: string;
  /** The invoice's version the person saw when they asked to issue it. */
  readonly expectedVersion?: string;
}

/**
 * Issues a draft: the database gives it the next number of its series (gap-free, under the
 * counter's row lock), the issue and due dates and the customer's tax data, in this one operation.
 * Refused without the capability, without lines, or for anything but a draft.
 */
export async function issueInvoice(
  engine: Engine,
  actor: Actor,
  input: IssueInput,
): Promise<{ operationId: string | null; number: string }> {
  await requirePermission(actor, ISSUE_CAPABILITY, "write");
  await requirePermission(actor, INVOICE_SUBJECT, "write");
  const invoice = await withActor(actor, (tx) => readInvoice(tx, input.invoiceId));
  if (!invoice) throw new RecordError("not_found", { subject: INVOICE_SUBJECT });
  if (invoice.status !== "draft") {
    throw new RecordError("locked", { subject: INVOICE_SUBJECT, reason: "invoicing.locks.issued" });
  }
  if (invoice.lineCount === 0) throw invalid(INVOICE_SUBJECT, "status", "invoicing.errors.noLines");
  const result = await engine.records.save(
    actor,
    INVOICE_SUBJECT,
    {
      id: invoice.id,
      values: { status: "issued" },
      ...(input.expectedVersion ? { expectedVersion: input.expectedVersion } : {}),
    },
    {
      // The status is serviceOnly: only issuing moves it.
      internal: true,
      summary: { key: "invoicing.operations.issued", params: { customer: invoice.customerName } },
    },
  );
  return { operationId: result.operationId, number: String(result.record.values.number ?? "") };
}

export interface RectifyInput {
  readonly invoiceId: string;
  /** Why it is corrected (shown on the rectifying invoice and its PDF). */
  readonly reason: string;
}

/**
 * A rectifying invoice of an issued invoice (DIRECTRICES 9.2): a draft copy of every line with the
 * quantity negated — the full amount, so issuing it as it is cancels the original; its lines may
 * be changed before (a partial correction). For the same customer, with the reason; one per
 * invoice (the database keeps it too). Issued in the rectifying series with its own counter. One
 * operation.
 */
export async function createRectifying(
  engine: Engine,
  actor: Actor,
  input: RectifyInput,
): Promise<{ operationId: string; invoiceId: string; reference: string }> {
  await requirePermission(actor, INVOICE_SUBJECT, "write");
  await requirePermission(actor, INVOICE_LINE_SUBJECT, "write");
  const reason = input.reason.trim();
  if (reason === "" || reason.length > 500) {
    throw invalid(INVOICE_SUBJECT, "rectify_reason", "invoicing.errors.reason");
  }
  const found = await withActor(actor, async (tx) => {
    const original = await readInvoice(tx, input.invoiceId);
    return original ? { original, lines: await readLines(tx, original.id) } : null;
  });
  if (!found) throw new RecordError("not_found", { subject: INVOICE_SUBJECT });
  const { original, lines } = found;
  if (original.kind !== "normal" || original.status !== "issued") {
    throw invalid(INVOICE_SUBJECT, "rectifies", "invoicing.errors.rectifies");
  }
  if (original.rectifiedById) {
    throw invalid(INVOICE_SUBJECT, "rectifies", "invoicing.errors.alreadyRectified");
  }

  const { operationId, result } = await engine.records.operation(
    actor,
    {
      kind: "save",
      subject: INVOICE_SUBJECT,
      summary: { key: "invoicing.operations.rectifying", params: { invoice: original.reference } },
    },
    async (context) => {
      const insert = context.insert;
      if (!insert) throw new Error("an invoice needs a write context of the core");
      // Kind, original and reason are not fields people write (read-only in the model): the row
      // is written here, inside this operation and as the actor (RLS, the guard and the audit).
      const [invoice] = await context.tx<{ id: string; reference: string }[]>`
        insert into app.invoicing_invoices
          (customer_id, kind, rectifies_id, rectify_reason, payment_terms_days, notes)
        values (${original.customerId}::uuid, 'rectifying', ${original.id}::uuid, ${reason},
          0, null)
        returning id::text, reference
      `;
      if (!invoice) throw new RecordError("not_found", { subject: INVOICE_SUBJECT });
      for (const line of lines) {
        const amounts = signedAmounts({
          quantity: -line.quantity,
          unitPrice: line.unitPrice,
          discount: line.discount,
          rateBp: line.rateBp,
        });
        await insert(
          INVOICE_LINE_SUBJECT,
          {
            invoice: invoice.id,
            product: line.productId,
            description: line.description,
            quantity: -line.quantity / 1000,
            unit_price: line.unitPrice,
            discount: line.discount / 100,
            tax_rate: line.rateId,
            tax_rate_bp: line.rateBp,
            amount_net: amounts.net,
            amount_tax: amounts.tax,
          },
          { internal: true },
        );
      }
      return invoice;
    },
  );
  return { operationId, invoiceId: result.id, reference: result.reference };
}
