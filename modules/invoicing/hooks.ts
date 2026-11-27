// Event names of the invoicing module, added to the core registry by module augmentation
// (DIRECTRICES 1.4), so a misspelt name or a wrong payload fails typecheck. Deliverable to webhooks
// (manifest `webhookEvents`); the payload carries ids and the few fields an integration needs.
// `invoicing.invoice.overdue` is a stub until stage 8 (a daily job): "overdue" is computed on read.

/** `invoicing.invoice.issued`: a draft got its number and is now final. */
export interface InvoiceIssuedEvent {
  readonly invoiceId: string;
  /** "F2026-0001". */
  readonly number: string;
  readonly customerId: string;
  /** The order it was made from, if any. */
  readonly orderId: string | null;
  /** Integer cents. */
  readonly total: number;
  readonly currency: string;
  /** YYYY-MM-DD. */
  readonly issueDate: string;
  readonly dueDate: string;
  readonly operationId: string;
}

/** `invoicing.invoice.paid`: a payment made an issued invoice fully paid. */
export interface InvoicePaidEvent {
  readonly invoiceId: string;
  readonly number: string;
  readonly customerId: string;
  /** Integer cents: what was due, now covered by its payments. */
  readonly total: number;
  readonly paymentId: string;
  readonly operationId: string;
}

declare module "@/core/hooks/registry" {
  interface EventMap {
    "invoicing.invoice.issued": InvoiceIssuedEvent;
    "invoicing.invoice.paid": InvoicePaidEvent;
  }
}

/** The events invoicing emits, all deliverable to webhooks (manifest `webhookEvents`). */
export const invoicingEvents = ["invoicing.invoice.issued", "invoicing.invoice.paid"] as const;
