// Event names of the sales module, added to the core registry by module augmentation (DIRECTRICES
// 1.4). `sales.order.confirmed` and `sales.order.cancelled` (and `sales.delivery.validated`, stage
// 5b) are declared by the inventory module, which listens to them (modules/inventory/hooks.ts):
// sales emits exactly those payload types (exported from inventory's api.ts) and does not declare
// the names again. Only the event no other module listens to is declared here, and the filter
// that lets invoicing lock an order.
import type { EmitContext } from "@/core/hooks";

/** `sales.quotation.sent`: a quotation was marked as sent to its customer. */
export interface SalesQuotationSentEvent {
  readonly orderId: string;
  /** The quotation's number (e.g. "P2026-0012"). */
  readonly reference: string;
  readonly customerId: string;
  readonly operationId: string;
}

/** The order a lock is asked about (filter `sales.order.locked_reason`). */
export interface SalesOrderLockTarget {
  readonly orderId: string;
}

declare module "@/core/hooks/registry" {
  interface EventMap {
    "sales.quotation.sent": SalesQuotationSentEvent;
  }
  interface FilterMap {
    /**
     * Why an order may no longer be cancelled, nor an operation on it undone: an i18n key, or
     * null. Invoicing (stage 6) answers it once an invoice exists for the order (DIRECTRICES 3.6,
     * 9.2). Asked inside the caller's transaction (`context.tx`, as the actor).
     */
    "sales.order.locked_reason": {
      value: string | null;
      args: [target: SalesOrderLockTarget, context: EmitContext];
    };
    /**
     * How much of each line of an order is invoiced (order line id → thousandths), or null when no
     * module says (the order's lines tab then shows no "Invoiced" column). Invoicing answers it
     * for people who read invoices (round 1, J01). Asked as the actor (`context.tx`).
     */
    "sales.order.invoiced_quantities": {
      value: Readonly<Record<string, number>> | null;
      args: [target: SalesOrderLockTarget, context: EmitContext];
    };
  }
}

/** The events sales emits, all deliverable to webhooks (manifest `webhookEvents`). */
export const salesEvents = [
  "sales.quotation.sent",
  "sales.order.confirmed",
  "sales.order.cancelled",
  "sales.delivery.validated",
] as const;
