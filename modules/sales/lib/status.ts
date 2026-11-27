// The status machine of an order (SPEC "Ventas"), shared by the server and the browser; the
// database keeps the same transitions (app.sales_order_transition_allowed). A quotation and an
// order are the same document: draft → sent ("Mark as sent") → confirmed (stock reserved), and
// any of them → cancelled (stock released); validated delivery notes move it to partially
// delivered and delivered, and only a delivered order is no longer cancelled.

export const orderStatuses = [
  "draft",
  "sent",
  "confirmed",
  "partially_delivered",
  "delivered",
  "cancelled",
] as const;

export type OrderStatus = (typeof orderStatuses)[number];

export function isOrderStatus(value: unknown): value is OrderStatus {
  return typeof value === "string" && (orderStatuses as readonly string[]).includes(value);
}

const transitions: Readonly<Record<OrderStatus, readonly OrderStatus[]>> = {
  draft: ["sent", "confirmed", "cancelled"],
  sent: ["confirmed", "cancelled"],
  // The delivered statuses follow the order's validated delivery notes (the database checks it).
  confirmed: ["cancelled", "partially_delivered", "delivered"],
  partially_delivered: ["delivered", "cancelled"],
  delivered: [],
  cancelled: [],
};

/** Whether a person may move an order from `from` to `to`. */
export function canTransition(from: OrderStatus, to: OrderStatus): boolean {
  return transitions[from].includes(to);
}

/** Lines change only while the order is still a quotation (DIRECTRICES: confirmed orders keep
 * their lines; only cancel). */
export function linesEditable(status: OrderStatus): boolean {
  return status === "draft" || status === "sent";
}

/**
 * The status bar's steps, in order (no bar for a cancelled order); a partially delivered order is
 * on the last step, named by its own status.
 */
export const statusSteps = [
  "draft",
  "sent",
  "confirmed",
  "delivered",
] as const satisfies readonly OrderStatus[];

/** The step an order is on: its status, or "delivered" while partially delivered. */
export function currentStep(status: OrderStatus): (typeof statusSteps)[number] | null {
  if (status === "partially_delivered") return "delivered";
  return (statusSteps as readonly string[]).includes(status)
    ? (status as (typeof statusSteps)[number])
    : null;
}

/** Whether a delivery note may be made from an order in this status. */
export function deliverable(status: OrderStatus): boolean {
  return status === "confirmed" || status === "partially_delivered";
}

export const deliveryStatuses = ["draft", "validated", "cancelled"] as const;
export type DeliveryStatus = (typeof deliveryStatuses)[number];

export function isDeliveryStatus(value: unknown): value is DeliveryStatus {
  return typeof value === "string" && (deliveryStatuses as readonly string[]).includes(value);
}
