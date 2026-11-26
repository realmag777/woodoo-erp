// The status machine of an order (SPEC "Ventas"), shared by the server and the browser; the
// database keeps the same transitions (app.sales_order_transition_allowed). A quotation and an
// order are the same document: draft → sent ("Mark as sent") → confirmed (stock reserved), and
// any of them → cancelled (stock released). Deliveries (stage 5b) add the delivered statuses.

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
  confirmed: ["cancelled"],
  partially_delivered: [],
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

/** The status bar's steps, in order (cancelled is shown instead of them). */
export const statusSteps = ["draft", "sent", "confirmed"] as const satisfies readonly OrderStatus[];
