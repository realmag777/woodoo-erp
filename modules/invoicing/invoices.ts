// Invoices of the invoicing module (SPEC "Facturación"): reads for the record page, the invoice made
// from a sales order (through the sales module's public API: what was delivered and not yet
// invoiced — or, before any delivery, what was ordered and not yet invoiced; round 1, J01) and the
// issue — one save of the status through the record service, where the database numbers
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
import {
  documentTotals,
  FiguresError,
  lineAmounts,
  toUnits,
  type InvoiceLine,
  type OrderForInvoice,
  type SalesApi,
} from "@/modules/sales/api";

import {
  isInvoiceState,
  isInvoiceStatus,
  type InvoiceKind,
  type InvoiceState,
  type InvoiceStatus,
} from "./lib/status";
import { rectifyingAmounts, type LineRemainder } from "./lib/amounts";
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
  /** The rectifying invoices that correct this one (not deleted drafts), oldest first. */
  readonly rectifiedBy: readonly {
    readonly id: string;
    readonly reference: string;
    readonly draft: boolean;
  }[];
  /** Tax per rate (`rate`) or the sum of the lines' taxes (`line`, issued before round 1). */
  readonly taxRounding: "line" | "rate";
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
  /** Who made it (a draft is deleted by them or by people who issue). */
  readonly createdBy: string | null;
  /** The record's version (stale-write check), as the model engine computes it. */
  readonly version: string;
  /** Active lines. */
  readonly lineCount: number;
  /** Cents. */
  readonly total: number;
  /** Received less refunded. */
  readonly amountPaid: number;
  /**
   * What is still to be paid, 0 or more (0 for a draft, a cancelled or a rectifying invoice).
   */
  readonly amountDue: number;
  /** What is to be given back to the customer (a paid invoice rectified afterwards), 0 or more. */
  readonly amountRefund: number;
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
      rectified_by: { id: string; reference: string; draft: boolean }[] | null;
      tax_rounding: string;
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
      created_by: string | null;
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
      i.rectify_reason, i.tax_rounding,
      (select json_agg(json_build_object('id', x.id::text, 'reference', x.reference,
          'draft', x.status = 'draft') order by x.created_at, x.id)
        from app.invoicing_invoices x
        where x.rectifies_id = i.id and x.deleted_at is null) as rectified_by,
      i.issue_date::text, i.due_date::text, i.payment_terms_days,
      i.bill_name, i.bill_tax_id, i.bill_address,
      i.company_name, i.company_legal_name, i.company_tax_id, i.company_address, i.notes,
      i.created_by::text,
      ((extract(epoch from i.updated_at) * 1000000)::bigint)::text as version,
      (select count(*)::int from app.invoicing_invoice_lines l
        where l.invoice_id = i.id and l.deleted_at is null) as line_count,
      app.invoicing_invoice_total(i.id)::text as total,
      app.invoicing_amount_paid(i.id)::text as paid,
      app.invoicing_amount_due(i.id)::text as due
    from app.invoicing_invoices i
    left join app.invoicing_invoices o on o.id = i.rectifies_id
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
    rectifiedBy: row.rectified_by ?? [],
    taxRounding: row.tax_rounding === "line" ? "line" : "rate",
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
    createdBy: row.created_by,
    version: row.version,
    lineCount: row.line_count,
    total: Number(row.total),
    amountPaid: Number(row.paid),
    amountDue: Math.max(Number(row.due), 0),
    amountRefund: Math.max(-Number(row.due), 0),
  };
}

export interface LineRow {
  readonly id: string;
  readonly version: string;
  /** The order line it was invoiced from, if any. */
  readonly orderLineId: string | null;
  /** On a rectifying invoice: the original line it corrects, if any. */
  readonly sourceLineId: string | null;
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
      order_line_id: string | null;
      source_line_id: string | null;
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
      order_line_id::text, source_line_id::text, product_id::text, description, quantity::text, unit_price::text, discount::text,
      tax_rate_id, tax_rate_bp, amount_net::text, amount_tax::text
    from app.invoicing_invoice_lines
    where invoice_id = ${invoiceId}::uuid and deleted_at is null
    order by position, created_at, id
  `;
  return rows.map((row) => ({
    id: row.id,
    version: row.version,
    orderLineId: row.order_line_id,
    sourceLineId: row.source_line_id,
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

/**
 * The invoices of an order the actor may read (not deleted drafts), oldest first, with the state
 * people see (a cancelled one is marked on the order, round 2 J06).
 */
export async function invoicesOfOrder(
  tx: Tx,
  orderId: string,
): Promise<{ id: string; reference: string; status: string; state: string }[]> {
  if (!isUuid(orderId)) return [];
  return tx<{ id: string; reference: string; status: string; state: string }[]>`
    select id::text, reference, status, app.invoicing_state(id) as state
    from app.invoicing_invoices
    where order_id = ${orderId}::uuid and deleted_at is null
    order by created_at, id
  `;
}

/**
 * The invoiced lines of an order (order line id → thousandths), as the actor reads them, net of
 * what issued rectifying invoices took back (the order's lines tab, round 2 J06). What is left to
 * invoice stays on the gross quantities (invoicedQuantities): a credited return is not billed again.
 */
export async function invoicedOfOrder(tx: Tx, orderId: string): Promise<Map<string, number>> {
  if (!isUuid(orderId)) return new Map();
  const rows = await tx<{ id: string; quantity: string }[]>`
    select x.id::text as id, sum(x.quantity)::text as quantity
    from (
      select l.order_line_id as id, l.quantity
      from app.invoicing_invoice_lines l
      join app.invoicing_invoices i on i.id = l.invoice_id
      where i.order_id = ${orderId}::uuid and l.order_line_id is not null
        and l.deleted_at is null and i.deleted_at is null and i.kind = 'normal'
      union all
      select s.order_line_id, rl.quantity
      from app.invoicing_invoice_lines rl
      join app.invoicing_invoices r on r.id = rl.invoice_id
      join app.invoicing_invoice_lines s on s.id = rl.source_line_id
      join app.invoicing_invoices i on i.id = s.invoice_id
      where i.order_id = ${orderId}::uuid and s.order_line_id is not null
        and rl.deleted_at is null and r.deleted_at is null and r.status = 'issued'
    ) x
    group by x.id
  `;
  return new Map(rows.map((row) => [row.id, units(row.quantity, 1000)]));
}

/**
 * How much of each line of an order is on its ordinary invoices (drafts included, not deleted
 * ones), in thousandths, as the actor reads them.
 */
export async function invoicedQuantities(
  tx: Tx,
  orderLineIds: readonly string[],
): Promise<Map<string, number>> {
  const ids = orderLineIds.filter(isUuid);
  if (ids.length === 0) return new Map();
  const rows = await tx<{ id: string; quantity: string }[]>`
    select l.order_line_id::text as id, sum(l.quantity)::text as quantity
    from app.invoicing_invoice_lines l
    join app.invoicing_invoices i on i.id = l.invoice_id
    where l.order_line_id = any(${ids}::uuid[]) and l.deleted_at is null
      and i.deleted_at is null and i.kind = 'normal'
    group by l.order_line_id
  `;
  return new Map(rows.map((row) => [row.id, units(row.quantity, 1000)]));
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
 * A draft invoice from a sales order: what is still to be invoiced of each line — once something
 * was delivered, what was delivered and not yet invoiced; before any delivery, what was ordered and
 * not yet invoiced — at the order's prices, discounts and rates, the amounts recomputed by the same
 * totals. An order may so have several invoices (the database keeps each order line within its
 * ordered quantity); the order must be confirmed or (partially) delivered, which the sales API
 * checks with write on orders. One operation, undoable while the invoice is a draft.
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
      // The module's own kind (as the MCP tool's): one document, so its undo needs no `bulk`.
      kind: "invoicing_from_order",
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

/** An order line with what is still to be invoiced of it (thousandths, more than 0). */
export interface BillableLine extends InvoiceLine {
  readonly billable: number;
}

/**
 * What is still to be invoiced of each line of an order (only lines with something left): once
 * anything was delivered, the delivered quantity, else the ordered one, less what is already on
 * its ordinary invoices (drafts included). Pure.
 */
export function billableLines(
  order: Pick<OrderForInvoice, "anyDelivered" | "lines">,
  invoiced: ReadonlyMap<string, number>,
): BillableLine[] {
  return order.lines.flatMap((line) => {
    const ordered = toUnits(Number(line.quantity), 3) ?? 0;
    const delivered = toUnits(Number(line.delivered), 3) ?? 0;
    const target = Math.min(order.anyDelivered ? delivered : ordered, ordered);
    const billable = target - (invoiced.get(line.orderLineId) ?? 0);
    return billable > 0 ? [{ ...line, billable }] : [];
  });
}

/** The order and what is left to invoice of it, as the actor reads them, or null. */
export async function orderBillable(
  sales: Pick<SalesApi, "getOrderForInvoice">,
  actor: Actor,
  orderId: string,
): Promise<{ order: OrderForInvoice; lines: BillableLine[] } | null> {
  const order = await sales.getOrderForInvoice(actor, orderId);
  if (!order) return null;
  const invoiced = await withActor(actor, (tx) =>
    invoicedQuantities(
      tx,
      order.lines.map((line) => line.orderLineId),
    ),
  );
  return { order, lines: billableLines(order, invoiced) };
}

/** The order to invoice and its lines' values, after every check of an invoice from an order. */
async function invoiceDraftOf(engine: Engine, actor: Actor, orderId: string) {
  await requirePermission(actor, INVOICE_SUBJECT, "write");
  await requirePermission(actor, INVOICE_LINE_SUBJECT, "write");
  const sales = engine.modules.getModuleApi("sales");
  await sales.markInvoiced(actor, orderId);
  const found = await orderBillable(sales, actor, orderId);
  if (!found) throw new RecordError("not_found", { subject: INVOICE_SUBJECT });
  const { order } = found;
  if (order.lines.length === 0) throw invalid(INVOICE_SUBJECT, "order", "invoicing.errors.noLines");
  if (found.lines.length === 0) {
    throw invalid(INVOICE_SUBJECT, "order", "invoicing.errors.orderInvoiced");
  }
  return { order, lines: draftLinesOf(found.lines) };
}

/**
 * The invoice lines made from what is left to invoice of an order's lines, at the order's prices,
 * discounts and rates, the amounts recomputed by the same totals (cents). Pure.
 */
export function draftLinesOf(billable: readonly BillableLine[]): DraftLine[] {
  return billable.map((line): DraftLine => {
    const quantity = line.billable;
    const discount = toUnits(Number(line.discount), 2);
    if (discount === null) {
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
}

/** What "Create invoice" will bill (its confirmation, round 2 C02): the lines and the total. */
export interface DraftSummary {
  /** Something was delivered: what was delivered and not invoiced; else what was ordered. */
  readonly delivered: boolean;
  readonly lines: readonly {
    readonly description: string;
    readonly quantity: number;
    /** The line's product (its unit is shown), or null for free text. */
    readonly product: string | null;
  }[];
  /** Cents, VAT included, rounded per rate as the invoice will be. */
  readonly total: number;
}

/** The summary of the draft an order would give (pure; null when a line cannot be priced). */
export function draftSummary(
  order: Pick<OrderForInvoice, "anyDelivered">,
  billable: readonly BillableLine[],
): DraftSummary | null {
  let lines: DraftLine[];
  try {
    lines = draftLinesOf(billable);
  } catch {
    return null;
  }
  const totals = documentTotals(
    lines.map((line) => ({
      rateId: line.tax_rate,
      rateBp: line.tax_rate_bp,
      net: line.amount_net,
      tax: line.amount_tax,
    })),
  );
  return {
    delivered: order.anyDelivered,
    lines: lines.map((line) => ({
      description: line.description,
      quantity: Math.round(line.quantity * 1000),
      product: line.product,
    })),
    total: totals.total,
  };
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
 * What is still not rectified of each line of an invoice: its quantity (thousandths), net and tax
 * (cents) less what issued rectifying invoices took back of it. Read as the actor.
 */
export async function unrectified(
  tx: Tx,
  lines: readonly Pick<LineRow, "id" | "quantity" | "net" | "tax">[],
): Promise<Map<string, LineRemainder>> {
  const ids = lines.map((line) => line.id).filter(isUuid);
  const rows =
    ids.length === 0
      ? []
      : await tx<{ id: string; quantity: string; net: string; tax: string }[]>`
          select rl.source_line_id::text as id, (-sum(rl.quantity))::text as quantity,
            (-sum(rl.amount_net))::text as net, (-sum(rl.amount_tax))::text as tax
          from app.invoicing_invoice_lines rl
          join app.invoicing_invoices r on r.id = rl.invoice_id
          where rl.source_line_id = any(${ids}::uuid[]) and rl.deleted_at is null
            and r.deleted_at is null and r.status = 'issued'
          group by rl.source_line_id
        `;
  const taken = new Map(rows.map((row) => [row.id, row]));
  return new Map(
    lines.map((line) => {
      const row = taken.get(line.id);
      return [
        line.id,
        {
          quantity: line.quantity - (row ? units(row.quantity, 1000) : 0),
          net: line.net - Number(row?.net ?? 0),
          tax: line.tax - Number(row?.tax ?? 0),
        },
      ];
    }),
  );
}

/**
 * A rectifying invoice's earlier bases per rate (`rateId:rateBp` → signed cents): what the
 * rectifying invoices of the same original issued before it took back — its VAT per rate is
 * rounded on top of them (app.invoicing_invoice_tax does the same). Empty for any other invoice.
 */
export async function earlierBases(
  tx: Tx,
  invoice: Pick<InvoiceHead, "id" | "kind" | "rectifiesId">,
): Promise<Map<string, number>> {
  if (invoice.kind !== "rectifying" || !invoice.rectifiesId) return new Map();
  const rows = await tx<{ key: string; base: string }[]>`
    select pl.tax_rate_id || ':' || pl.tax_rate_bp as key, sum(pl.amount_net)::text as base
    from app.invoicing_invoices i
    join app.invoicing_invoices p on p.rectifies_id = i.rectifies_id and p.id <> i.id
      and p.status = 'issued' and p.deleted_at is null
      and (i.issued_at is null or (p.issued_at, p.id) < (i.issued_at, i.id))
    join app.invoicing_invoice_lines pl on pl.invoice_id = p.id and pl.deleted_at is null
    where i.id = ${invoice.id}::uuid
    group by pl.tax_rate_id, pl.tax_rate_bp
  `;
  return new Map(rows.map((row) => [row.key, Number(row.base)]));
}

/**
 * A rectifying invoice of an issued invoice (DIRECTRICES 9.2): a draft copy of every line not yet
 * rectified, with what is left of its quantity negated — so issuing it as it is cancels the
 * original; its lines may be changed before (a partial correction), and another rectifying invoice
 * may follow for what is still left (round 1, J04). For the same customer, with the reason; one
 * draft at a time (the database keeps it too). Rectifying, like issuing, needs the
 * `invoicing_issue` capability. Issued in the rectifying series with its own counter. One
 * operation.
 */
export async function createRectifying(
  engine: Engine,
  actor: Actor,
  input: RectifyInput,
): Promise<{ operationId: string; invoiceId: string; reference: string }> {
  await requirePermission(actor, ISSUE_CAPABILITY, "write");
  await requirePermission(actor, INVOICE_SUBJECT, "write");
  await requirePermission(actor, INVOICE_LINE_SUBJECT, "write");
  const reason = input.reason.trim();
  if (reason === "" || reason.length > 500) {
    throw invalid(INVOICE_SUBJECT, "rectify_reason", "invoicing.errors.reason");
  }
  const found = await withActor(actor, async (tx) => {
    const original = await readInvoice(tx, input.invoiceId);
    if (!original) return null;
    const all = await readLines(tx, original.id);
    const left = await unrectified(tx, all);
    const lines = all.flatMap((line) => {
      const remainder = left.get(line.id);
      return remainder && remainder.quantity > 0 ? [{ ...line, remainder }] : [];
    });
    return { original, lines };
  });
  if (!found) throw new RecordError("not_found", { subject: INVOICE_SUBJECT });
  const { original, lines } = found;
  if (original.kind !== "normal" || original.status !== "issued") {
    throw invalid(INVOICE_SUBJECT, "rectifies", "invoicing.errors.rectifies");
  }
  if (original.rectifiedBy.some((rectifying) => rectifying.draft)) {
    throw invalid(INVOICE_SUBJECT, "rectifies", "invoicing.errors.alreadyRectified");
  }
  if (lines.length === 0) {
    throw invalid(INVOICE_SUBJECT, "rectifies", "invoicing.errors.nothingToRectify");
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
        // All of what is left of the line: exactly its net and tax still left.
        const amounts = rectifyingAmounts(
          {
            quantity: -line.remainder.quantity,
            unitPrice: line.unitPrice,
            discount: line.discount,
            rateBp: line.rateBp,
          },
          line,
        );
        await insert(
          INVOICE_LINE_SUBJECT,
          {
            invoice: invoice.id,
            source_line: line.id,
            product: line.productId,
            description: line.description,
            quantity: -line.remainder.quantity / 1000,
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
