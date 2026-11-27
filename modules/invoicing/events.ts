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
