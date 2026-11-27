// The invoicing module's domain events (SPEC, manifest `webhookEvents`), emitted from the core's
// `record.invoicing.invoice.saved` inside the write's transaction, so each commits — and reaches the
// outbox for webhooks — with the change that caused it, or not at all (DIRECTRICES 1.4):
// - `invoicing.invoice.issued` when a draft is issued (its number, dates and total are final).
// The previous status comes from the write's own audit entry (the only store of before-values).
import "server-only";

import type { EmitContext, EventName, EventPayload, RecordSavedEvent } from "@/core/hooks";
import { isWriteContext } from "@/core/records";

export type Emit = <N extends EventName>(
  event: N,
  payload: EventPayload<N>,
  context?: EmitContext,
) => Promise<void>;

export async function onInvoiceSaved(
  saved: RecordSavedEvent,
  context: EmitContext | undefined,
  emit: Emit,
): Promise<void> {
  if (saved.action !== "update" || !isWriteContext(context)) return;
  const { tx } = context;
  const [entry] = await tx<{ before_status: string | null; after_status: string | null }[]>`
    select before ->> 'status' as before_status, after ->> 'status' as after_status
    from app.core_audit_log
    where operation_id = ${saved.operationId}::uuid
      and subject = 'invoicing.invoice'
      and record_id = ${saved.recordId}::uuid
    order by id desc
    limit 1
  `;
  if (entry?.before_status !== "draft" || entry.after_status !== "issued") return;
  const [invoice] = await tx<
    {
      number: string;
      customer_id: string;
      order_id: string | null;
      total: string;
      currency: string;
      issue_date: string;
      due_date: string;
    }[]
  >`
    select number, customer_id::text, order_id::text, app.invoicing_invoice_total(id)::text as total,
      currency, issue_date::text, due_date::text
    from app.invoicing_invoices where id = ${saved.recordId}::uuid
  `;
  if (!invoice) return;
  await emit(
    "invoicing.invoice.issued",
    {
      invoiceId: saved.recordId,
      number: invoice.number,
      customerId: invoice.customer_id,
      orderId: invoice.order_id,
      total: Number(invoice.total),
      currency: invoice.currency,
      issueDate: invoice.issue_date,
      dueDate: invoice.due_date,
      operationId: saved.operationId,
    },
    context,
  );
}

/**
 * `invoicing.invoice.paid` when a new payment covers what was still due — once: the invoice owed
 * something before this payment and owes nothing after it. An undo emits nothing.
 */
export async function onPaymentSaved(
  saved: RecordSavedEvent,
  context: EmitContext | undefined,
  emit: Emit,
): Promise<void> {
  if (saved.action !== "create" || !isWriteContext(context)) return;
  const { tx } = context;
  const [row] = await tx<
    {
      invoice_id: string;
      amount: string;
      number: string | null;
      customer_id: string;
      balance: string;
      due: string;
    }[]
  >`
    select p.invoice_id::text, p.amount::text, i.number, i.customer_id::text,
      app.invoicing_balance(i.id)::text as balance, app.invoicing_amount_due(i.id)::text as due
    from app.invoicing_payments p join app.invoicing_invoices i on i.id = p.invoice_id
    where p.id = ${saved.recordId}::uuid
  `;
  if (!row?.number || Number(row.due) > 0 || Number(row.due) + Number(row.amount) <= 0) return;
  await emit(
    "invoicing.invoice.paid",
    {
      invoiceId: row.invoice_id,
      number: row.number,
      customerId: row.customer_id,
      total: Number(row.balance),
      paymentId: saved.recordId,
      operationId: saved.operationId,
    },
    context,
  );
}
