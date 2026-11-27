// The statuses of an invoice (SPEC "Facturación"), shared by the server and the browser. A draft
// changes freely and has no number; issuing (the `invoicing_issue` capability) numbers it and makes
// it final — the database refuses any change of an issued invoice (DIRECTRICES 9.2). Stage 6b adds
// payments (issued → paid), the computed "overdue" and rectifying invoices.

export const invoiceStatuses = ["draft", "issued", "paid", "cancelled"] as const;

export type InvoiceStatus = (typeof invoiceStatuses)[number];

export function isInvoiceStatus(value: unknown): value is InvoiceStatus {
  return typeof value === "string" && (invoiceStatuses as readonly string[]).includes(value);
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
