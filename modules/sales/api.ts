// Public API of the sales module (DIRECTRICES 1.3): what invoicing (stage 6) calls to make an
// invoice from an order or a delivery note. The only file other modules may import (besides
// `import type` of the manifest). Every function runs as the given actor: read permission first,
// then RLS; another module never gets more than its caller may see. The queries load on first call
// (the manifest is also read by the proxy, which must not load database code).
//
// Locks are not kept here: invoicing answers the filter `sales.order.locked_reason` (hooks.ts)
// once an invoice exists, and sales then refuses to cancel the order or undo operations on it.
import type { Actor } from "@/core/db";

export type { SalesOrderLockTarget, SalesQuotationSentEvent } from "./hooks";

// The totals of sales documents (integer cents, rounding half up, the tax rounded once per rate),
// shared with invoicing so an invoice adds up exactly as its order (pure, no database code).
export {
  documentTotals,
  FiguresError,
  lineAmounts,
  rateTax,
  toUnits,
  type AmountLine,
  type DocumentTotals,
  type FiguresProblem,
  type LineFigures,
  type RateTotal,
  type TotalsOptions,
} from "./lib/totals";

/** A line as an invoice needs it. Amounts in integer cents (EUR), quantities in decimal text. */
export interface InvoiceLine {
  readonly orderLineId: string;
  readonly productId: string | null;
  readonly description: string;
  /** Decimal text with three decimals ("2.500"). */
  readonly quantity: string;
  readonly unitPrice: number;
  /** Percent with two decimals ("12.50"). */
  readonly discount: string;
  readonly taxRateId: string;
  /** Basis points: 2100 = 21 %. */
  readonly taxRateBp: number;
}

export interface OrderForInvoice {
  readonly id: string;
  readonly number: string;
  readonly status: string;
  readonly customerId: string;
  readonly currency: string;
  /** Whether any delivery note of the order is validated. */
  readonly anyDelivered: boolean;
  readonly lines: readonly (InvoiceLine & {
    readonly net: number;
    readonly tax: number;
    /** Delivered by validated delivery notes, decimal text ("2.000"). */
    readonly delivered: string;
  })[];
}

export interface DeliveryForInvoice {
  readonly id: string;
  readonly number: string;
  readonly orderId: string;
  readonly orderNumber: string;
  readonly customerId: string;
  /** Only a validated note is invoiced. */
  readonly status: string;
  /** The delivered quantities, at the order lines' prices, discounts and rates. */
  readonly lines: readonly InvoiceLine[];
}

export interface SalesApi {
  /** One order the actor may read, with its lines, or null. Throws PermissionError without read. */
  getOrderForInvoice(actor: Actor, id: string): Promise<OrderForInvoice | null>;
  /** One delivery note the actor may read, with its lines, or null. */
  getDeliveryForInvoice(actor: Actor, id: string): Promise<DeliveryForInvoice | null>;
  /**
   * Checks that an order may be invoiced by the actor — write on orders, confirmed or (partially)
   * delivered — and throws a RecordError otherwise. It keeps no state: invoicing records the link
   * and answers `sales.order.locked_reason` (stub until stage 6).
   */
  markInvoiced(actor: Actor, orderId: string): Promise<void>;
}

declare module "@/core/modules/types" {
  interface ModuleApiMap {
    sales: SalesApi;
  }
}

const invoices = () => import("./invoices");

export const salesApi: SalesApi = {
  getOrderForInvoice: async (actor, id) => (await invoices()).getOrderForInvoice(actor, id),
  getDeliveryForInvoice: async (actor, id) => (await invoices()).getDeliveryForInvoice(actor, id),
  markInvoiced: async (actor, orderId) => (await invoices()).markInvoiced(actor, orderId),
};
