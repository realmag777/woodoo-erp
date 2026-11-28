// The full demo of the invoicing module (stage 9): three more invoices, issued in the last days —
// so "Revenue this month" has figures on a freshly seeded demo — after the minimal seed's (./seed.mts
// runs them in one list, in issue-date order, so the numbers stay gap-free and follow the dates:
// F<year>-0006…). Two come from delivered orders of the sales demo (one paid in full by card,
// one waiting for payment), one is written by hand and paid by transfer. A day is never before the
// first of the current month, nor before the minimal seed's last issue (2026-11-20).
import type { InvoiceSeed } from "./seed.mts";

const id = (n: number) => `6c1f0000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const contact = (n: number) => `6a1f1000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const order = (n: number) => `5a1f0000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const LAST_MINIMAL_ISSUE = "2026-11-20";

/** `days` before today in Madrid (YYYY-MM-DD), but not before this month or the minimal seed. */
export function recentDay(days: number, now: Date = new Date()): string {
  const format = (date: Date) =>
    new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Madrid" }).format(date);
  const today = format(now);
  const day = format(new Date(now.getTime() - days * 86_400_000));
  const monthStart = `${today.slice(0, 8)}01`;
  return [day, monthStart, LAST_MINIMAL_ISSUE].sort().at(-1) as string;
}

export const demoInvoiceIds = {
  paidVicente: id(9),
  paidCostaBlanca: id(10),
  unpaidRaco: id(11),
} as const;

/** In issue-date order, after the minimal seed's. */
export const demoInvoices: readonly InvoiceSeed[] = [
  {
    id: demoInvoiceIds.paidVicente,
    customer: contact(18),
    order: order(11),
    terms: 0,
    issued: recentDay(3),
    payInFull: { n: 4, method: "card" },
  },
  {
    id: demoInvoiceIds.paidCostaBlanca,
    customer: contact(10),
    lines: [
      { description: "Duplicado de llaves (40 copias)", quantity: "40", price: 300, rate: "iva21" },
      { description: "Afilado de herramientas", quantity: "6", price: 600, rate: "iva21" },
    ],
    terms: 15,
    issued: recentDay(2),
    notes: "Apartamentos de la avenida de Europa.",
    payInFull: { n: 5, method: "transfer", reference: "TRF 4602" },
  },
  {
    id: demoInvoiceIds.unpaidRaco,
    customer: contact(9),
    order: order(12),
    terms: 30,
    issued: recentDay(1),
  },
];
