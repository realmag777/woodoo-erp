// Minimal seed of the invoicing module for its own tests and for trying it out (DIRECTRICES 8.3):
// the hardware shop's invoices in every state — five issued ones (two paid, one overdue, one unpaid,
// one cancelled by its rectifying invoice), the rectifying invoice, and two drafts (one from the
// confirmed order of the sales seed, one by hand). Issued invoices go through the database's own
// issue: drafts first, with their lines, then the status — so the numbers come from the series'
// counters, in date order (F<year>-0001…0005, R<year>-0001), and the customer's and the company's
// tax data are snapshotted; a system job may date what it issues (the overdue one is back-dated).
// Payments are written after the issue. Customers of the crm seed, orders of the sales seed,
// Spanish descriptions, EUR, amounts computed by the sales module's totals. The full demo (stage 9,
// ./demo-seed.mts) follows in the same list. Idempotent: fixed ids,
// `on conflict do nothing`, lines only on an invoice without any, an issue only of a draft. Run by
// `npm run db:seed-modules` inside its system transaction (scripts/db/module-seeds.mts), after crm,
// inventory and sales.
import type { Tx } from "@/core/db";

import { demoInvoices } from "./demo-seed.mts";
import { signedAmounts } from "./lib/amounts";

const id = (n: number) => `6c1f0000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const paymentId = (n: number) => `6c2f0000-0000-4000-8000-${String(n).padStart(12, "0")}`;

export const seedIds = {
  paidAna: id(1),
  paidMarAzul: id(2),
  draftTaller: id(3),
  draftRuiz: id(4),
  overdueLevante: id(5),
  cancelledJorge: id(6),
  rectifyingJorge: id(7),
  unpaidRuiz: id(8),
} as const;

// The crm and sales seeds' fixed ids (modules/crm/seed.mts, modules/sales/seed.mts).
const contact = (n: number) => `6a1f1000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const order = (n: number) => `5a1f0000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const rates = { iva21: 2100, iva10: 1000, iva4: 400, iva0: 0 } as const;

interface ManualLine {
  readonly description: string;
  /** Decimal text. */
  readonly quantity: string;
  /** Cents. */
  readonly price: number;
  readonly rate: keyof typeof rates;
}

export interface PaymentSeed {
  readonly n: number;
  readonly date: string;
  /** Cents. */
  readonly amount: number;
  readonly method: "transfer" | "card" | "cash" | "direct_debit";
  readonly reference: string | null;
}

export interface InvoiceSeed {
  readonly id: string;
  readonly customer: string;
  /** From this order (all its lines), by hand with `lines`, or rectifying `rectifies`. */
  readonly order?: string;
  readonly rectifies?: { readonly id: string; readonly reason: string };
  readonly lines?: readonly ManualLine[];
  readonly terms: number;
  /** Issued on this date (YYYY-MM-DD), or a draft. */
  readonly issued: string | null;
  readonly notes?: string;
  readonly payments?: readonly PaymentSeed[];
  /** One payment of everything still due, on the issue date (its amount from the database). */
  readonly payInFull?: Pick<PaymentSeed, "n" | "method"> & { readonly reference?: string };
}

// In issue-date order: the numbers follow it.
const minimalInvoices: readonly InvoiceSeed[] = [
  {
    id: seedIds.overdueLevante,
    customer: contact(1),
    lines: [
      {
        description: "Alquiler de andamio modular (septiembre)",
        quantity: "1",
        price: 45000,
        rate: "iva21",
      },
      {
        description: "Transporte y montaje del andamio",
        quantity: "1",
        price: 8000,
        rate: "iva21",
      },
    ],
    terms: 30,
    issued: "2026-10-01",
  },
  {
    id: seedIds.cancelledJorge,
    customer: contact(12),
    lines: [
      {
        description: "Curso de bricolaje básico (4 sesiones)",
        quantity: "1",
        price: 9000,
        rate: "iva21",
      },
    ],
    terms: 15,
    issued: "2026-10-20",
  },
  {
    id: seedIds.rectifyingJorge,
    customer: contact(12),
    rectifies: { id: seedIds.cancelledJorge, reason: "Curso anulado por falta de plazas." },
    terms: 0,
    issued: "2026-10-25",
  },
  {
    id: seedIds.paidAna,
    customer: contact(11),
    order: order(5),
    terms: 30,
    issued: "2026-11-10",
    payments: [{ n: 1, date: "2026-11-12", amount: 11385, method: "card", reference: null }],
  },
  {
    id: seedIds.paidMarAzul,
    customer: contact(3),
    lines: [
      {
        description: "Mantenimiento de jardines (noviembre)",
        quantity: "1",
        price: 18000,
        rate: "iva21",
      },
      { description: "Abono orgánico 25 kg", quantity: "3", price: 1250, rate: "iva10" },
    ],
    terms: 15,
    issued: "2026-11-15",
    notes: "Transferencia a la cuenta habitual.",
    payments: [
      { n: 2, date: "2026-11-20", amount: 10000, method: "transfer", reference: "TRF 4471" },
      { n: 3, date: "2026-11-26", amount: 15905, method: "transfer", reference: "TRF 4520" },
    ],
  },
  {
    id: seedIds.unpaidRuiz,
    customer: contact(2),
    lines: [
      {
        description: "Revisión de herramientas eléctricas",
        quantity: "2",
        price: 3500,
        rate: "iva21",
      },
    ],
    terms: 30,
    issued: "2026-11-20",
  },
  { id: seedIds.draftTaller, customer: contact(2), order: order(2), terms: 30, issued: null },
  {
    id: seedIds.draftRuiz,
    customer: contact(2),
    lines: [
      {
        description: "Reparación de persiana del taller",
        quantity: "1",
        price: 6500,
        rate: "iva21",
      },
    ],
    terms: 30,
    issued: null,
  },
];

// The full demo (stage 9) after them, issued later: the numbers keep following the dates.
const invoices: readonly InvoiceSeed[] = [...minimalInvoices, ...demoInvoices];

async function addLines(tx: Tx, invoice: InvoiceSeed): Promise<void> {
  const [existing] = await tx<{ n: number }[]>`
    select count(*)::int as n from app.invoicing_invoice_lines where invoice_id = ${invoice.id}::uuid
  `;
  if ((existing?.n ?? 0) > 0) return;
  if (invoice.order) {
    // Every line of the order, as the module's "Create invoice" copies them.
    await tx`
      insert into app.invoicing_invoice_lines
        (invoice_id, position, order_line_id, product_id, description, quantity, unit_price,
         discount, tax_rate_id, tax_rate_bp, amount_net, amount_tax)
      select ${invoice.id}::uuid, l.position, l.id, l.product_id, l.description, l.quantity,
        l.unit_price, l.discount, l.tax_rate_id, l.tax_rate_bp, l.amount_net, l.amount_tax
      from app.sales_order_lines l
      where l.order_id = ${invoice.order}::uuid and l.deleted_at is null
      order by l.position
    `;
  }
  if (invoice.rectifies) {
    // Every line of the original negated, as the module's "Rectify" copies them.
    await tx`
      insert into app.invoicing_invoice_lines
        (invoice_id, position, source_line_id, product_id, description, quantity, unit_price,
         discount, tax_rate_id, tax_rate_bp, amount_net, amount_tax)
      select ${invoice.id}::uuid, l.position, l.id, l.product_id, l.description, -l.quantity,
        l.unit_price, l.discount, l.tax_rate_id, l.tax_rate_bp, -l.amount_net, -l.amount_tax
      from app.invoicing_invoice_lines l
      where l.invoice_id = ${invoice.rectifies.id}::uuid and l.deleted_at is null
      order by l.position
    `;
  }
  for (const [index, line] of (invoice.lines ?? []).entries()) {
    const amounts = signedAmounts({
      quantity: Math.round(Number(line.quantity) * 1000),
      unitPrice: line.price,
      discount: 0,
      rateBp: rates[line.rate],
    });
    await tx`
      insert into app.invoicing_invoice_lines
        (invoice_id, position, description, quantity, unit_price, tax_rate_id, tax_rate_bp,
         amount_net, amount_tax)
      values (${invoice.id}::uuid, ${index + 1}, ${line.description},
        ${line.quantity}::numeric, ${line.price}, ${line.rate}, ${rates[line.rate]},
        ${amounts.net}, ${amounts.tax})
    `;
  }
}

export async function seed(tx: Tx): Promise<void> {
  for (const invoice of invoices) {
    await tx`
      insert into app.invoicing_invoices
        (id, customer_id, order_id, kind, rectifies_id, rectify_reason, payment_terms_days, notes)
      values (${invoice.id}::uuid, ${invoice.customer}::uuid, ${invoice.order ?? null}::uuid,
        ${invoice.rectifies ? "rectifying" : "normal"}, ${invoice.rectifies?.id ?? null}::uuid,
        ${invoice.rectifies?.reason ?? null}, ${invoice.terms}, ${invoice.notes ?? null})
      on conflict (id) do nothing
    `;
    await addLines(tx, invoice);
    if (invoice.issued) {
      // The database issues it: number from the counter, due date, both parties' tax data (a
      // rectifying invoice in its own series, cancelling the original it brings to zero).
      await tx`
        update app.invoicing_invoices set status = 'issued', issue_date = ${invoice.issued}::date
        where id = ${invoice.id}::uuid and status = 'draft'
      `;
    }
    for (const payment of invoice.payments ?? []) {
      await tx`
        insert into app.invoicing_payments (id, invoice_id, payment_date, amount, method, reference)
        values (${paymentId(payment.n)}::uuid, ${invoice.id}::uuid, ${payment.date}::date,
          ${payment.amount}, ${payment.method}, ${payment.reference})
        on conflict (id) do nothing
      `;
    }
    if (invoice.payInFull && invoice.issued) {
      await tx`
        insert into app.invoicing_payments (id, invoice_id, payment_date, amount, method, reference)
        select ${paymentId(invoice.payInFull.n)}::uuid, i.id, i.issue_date,
          app.invoicing_amount_due(i.id), ${invoice.payInFull.method},
          ${invoice.payInFull.reference ?? null}
        from app.invoicing_invoices i
        where i.id = ${invoice.id}::uuid and i.status = 'issued'
          and app.invoicing_amount_due(i.id) > 0
        on conflict (id) do nothing
      `;
    }
  }
}
