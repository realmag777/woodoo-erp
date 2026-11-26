// Event names of the inventory module, added to the core registry by module augmentation
// (DIRECTRICES 1.4), so a misspelt name or a wrong payload fails typecheck.
//
// Emitted (deliverable to webhooks, manifest `webhookEvents`): `inventory.stock.moved` for every
// stock move, `inventory.stock.low` when a product's available stock crosses below its minimum.
// Quantities are decimal text with three decimals ("12.500"): exact, unlike binary floats.
//
// Listened: the sales documents' events. The sales module does not exist yet (stage 5) and the core
// knows nothing of either module, so inventory declares here the payloads it needs from them — the
// contract a sales document keeps when it moves stock (SPEC: the order reserves, its cancellation
// releases, the delivery note issues). The sales module emits exactly these types (exported from
// inventory's api.ts, the one file it may import) and does not declare the names again.

/** One product line of a sales document, as stock sees it. */
export interface StockLine {
  readonly productId: string;
  /** Positive, in the product's unit, at most three decimals. */
  readonly quantity: number;
}

/** `sales.order.confirmed`: reserve the lines for the order. */
export interface SalesOrderConfirmedEvent {
  readonly orderId: string;
  /** The order's number (e.g. "P2026-0012"): the moves' reason. */
  readonly reference: string;
  readonly lines: readonly StockLine[];
  readonly operationId: string;
}

/** `sales.order.cancelled`: release whatever the order still holds reserved. */
export interface SalesOrderCancelledEvent {
  readonly orderId: string;
  readonly reference: string;
  readonly operationId: string;
}

/** `sales.delivery.validated`: the lines leave the warehouse; their reservation ends. */
export interface SalesDeliveryValidatedEvent {
  readonly deliveryId: string;
  /** The order the delivery note comes from (whose reservation it releases). */
  readonly orderId: string;
  /** The delivery note's number (e.g. "A2026-0007"): the moves' reason. */
  readonly reference: string;
  readonly lines: readonly StockLine[];
  readonly operationId: string;
}

export interface StockMovedEvent {
  readonly moveId: string;
  readonly productId: string;
  readonly warehouseId: string;
  readonly kind: "in" | "out" | "adjustment" | "reservation" | "release";
  /** Signed by kind. */
  readonly quantity: string;
  /** Levels of the product in that warehouse after the move. */
  readonly onHand: string;
  readonly reserved: string;
  readonly available: string;
  /** The document that caused it, or null (an adjustment). */
  readonly source: { readonly subject: string; readonly id: string } | null;
  /** The move this one reverses (an undo), or null. */
  readonly reversesMoveId: string | null;
  readonly operationId: string;
}

export interface StockLowEvent {
  readonly productId: string;
  readonly warehouseId: string;
  readonly available: string;
  readonly minimum: string;
  readonly operationId: string;
}

declare module "@/core/hooks/registry" {
  interface EventMap {
    "inventory.stock.moved": StockMovedEvent;
    "inventory.stock.low": StockLowEvent;
    "sales.order.confirmed": SalesOrderConfirmedEvent;
    "sales.order.cancelled": SalesOrderCancelledEvent;
    "sales.delivery.validated": SalesDeliveryValidatedEvent;
  }
}

export const inventoryEvents = ["inventory.stock.moved", "inventory.stock.low"] as const;

/** The sales events inventory listens to (registered with `on()`; they fire once sales exists). */
export const salesEvents = [
  "sales.order.confirmed",
  "sales.order.cancelled",
  "sales.delivery.validated",
] as const;
