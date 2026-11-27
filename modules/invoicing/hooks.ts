// Event names of the invoicing module, added to the core registry by module augmentation
// (DIRECTRICES 1.4), so a misspelt name or a wrong payload fails typecheck. Deliverable to webhooks
// (manifest `webhookEvents`); the payload carries ids and the few fields an integration needs.
// Stage 6b adds `invoicing.invoice.paid` (and `overdue`, a stub until stage 8).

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

declare module "@/core/hooks/registry" {
  interface EventMap {
    "invoicing.invoice.issued": InvoiceIssuedEvent;
  }
}

/** The events invoicing emits, all deliverable to webhooks (manifest `webhookEvents`). */
export const invoicingEvents = ["invoicing.invoice.issued"] as const;
