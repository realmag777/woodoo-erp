// The statuses of an invoice (SPEC "Facturación"), shared by the server and the browser. A draft
// changes freely and has no number; issuing it (the `invoicing_issue` capability) numbers it and
// makes it final — the database refuses any change of an issued invoice (DIRECTRICES 9.2) but the
// one a rectifying invoice brings: cancelled, once rectified to zero. What people see (`state`) is
// computed when read: partly paid, paid once its payments cover what is due, overdue while unpaid
// after its due date, refund due while a rectifying invoice gave back more than is left to pay
// (app.invoicing_state).

/** Stored: what the issue made of it. */
export const invoiceStatuses = ["draft", "issued", "cancelled"] as const;
export type InvoiceStatus = (typeof invoiceStatuses)[number];

/** Read: what people see (computed by the database). */
export const invoiceStates = [
  "draft",
  "issued",
  "partly_paid",
  "paid",
  "overdue",
  "refund_due",
  "cancelled",
] as const;
export type InvoiceState = (typeof invoiceStates)[number];

export const invoiceKinds = ["normal", "rectifying"] as const;
export type InvoiceKind = (typeof invoiceKinds)[number];

/** Money in (a payment) or out (a refund to the customer). */
export const paymentKinds = ["payment", "refund"] as const;
export type PaymentKind = (typeof paymentKinds)[number];

/** How a payment was made. */
export const paymentMethods = ["transfer", "card", "cash", "direct_debit"] as const;
export type PaymentMethod = (typeof paymentMethods)[number];

export function isInvoiceStatus(value: unknown): value is InvoiceStatus {
  return typeof value === "string" && (invoiceStatuses as readonly string[]).includes(value);
}

export function isInvoiceState(value: unknown): value is InvoiceState {
  return typeof value === "string" && (invoiceStates as readonly string[]).includes(value);
}

export function isPaymentMethod(value: unknown): value is PaymentMethod {
  return typeof value === "string" && (paymentMethods as readonly string[]).includes(value);
}

/** The i18n key of why an invoice may no longer change, or null for a draft. */
export const ISSUED_LOCK_KEY = "invoicing.locks.issued";

export function invoiceLockedReason(status: unknown): string | null {
  return status === "draft" ? null : ISSUED_LOCK_KEY;
}

/** Only a draft takes changes to its lines and is issued. */
export function isDraft(status: unknown): boolean {
  return status === "draft";
}

/** An issued ordinary invoice with something still due takes payments. */
export function takesPayments(invoice: {
  readonly status: string;
  readonly kind: string;
  readonly amountDue: number;
}): boolean {
  return invoice.status === "issued" && invoice.kind === "normal" && invoice.amountDue > 0;
}

/** An ordinary invoice with money to give back (issued or cancelled) takes a refund. */
export function takesRefund(invoice: {
  readonly status: string;
  readonly kind: string;
  readonly amountRefund: number;
}): boolean {
  return invoice.status !== "draft" && invoice.kind === "normal" && invoice.amountRefund > 0;
}

/**
 * An issued ordinary invoice (not yet fully rectified: that one is cancelled) without a draft
 * rectifying invoice may get another rectifying invoice.
 */
export function rectifiable(invoice: {
  readonly status: string;
  readonly kind: string;
  readonly rectifiedBy: readonly { readonly draft: boolean }[];
}): boolean {
  return (
    invoice.status === "issued" &&
    invoice.kind === "normal" &&
    !invoice.rectifiedBy.some((rectifying) => rectifying.draft)
  );
}
