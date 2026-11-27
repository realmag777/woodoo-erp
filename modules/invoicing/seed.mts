// Minimal seed of the invoicing module for its own tests and for trying it out (DIRECTRICES 8.3):
// four invoices of the hardware shop — two issued (one from the delivered order of the sales seed,
// one by hand) and two drafts (one from the confirmed order, one by hand). Issued invoices go
// through the database's own issue: drafts first, with their lines, then the status, so the
// numbers come from the series' counters (F<year>-0001, F<year>-0002, in the order below) and the
// customer's tax data is snapshotted. Customers of the crm seed, orders of the sales seed, Spanish
// descriptions, EUR, amounts computed by the sales module's totals. Stage 6b adds payments and a
// rectifying invoice. Idempotent: fixed ids, `on conflict do nothing`, lines only on an invoice
// without any, an issue only of a draft. Run by `npm run db:seed-modules` inside its system
// transaction (scripts/db/seed-modules.mts), after crm, inventory and sales.
import type { Tx } from "@/core/db";
import { lineAmounts } from "@/modules/sales/api";

const id = (n: number) => `6c1f0000-0000-4000-8000-${String(n).padStart(12, "0")}`;

export const seedIds = {
  issuedAna: id(1),
  issuedMarAzul: id(2),
  draftTaller: id(3),
  draftRuiz: id(4),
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

interface InvoiceSeed {
  readonly id: string;
  readonly customer: string;
  /** From this order (all its lines), or by hand with `lines`. */
  readonly order: string | null;
  readonly lines: readonly ManualLine[];
  readonly terms: number;
  /** Issued on this date (YYYY-MM-DD), or a draft. */
  readonly issued: string | null;
  readonly notes: string | null;
}

const invoices: readonly InvoiceSeed[] = [
  {
    id: seedIds.issuedAna,
    customer: contact(11),
    order: order(5),
    lines: [],
    terms: 30,
    issued: "2026-11-10",
    notes: null,
  },
  {
    id: seedIds.issuedMarAzul,
    customer: contact(3),
    order: null,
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
  },
  {
    id: seedIds.draftTaller,
    customer: contact(2),
    order: order(2),
    lines: [],
    terms: 30,
    issued: null,
    notes: null,
  },
  {
    id: seedIds.draftRuiz,
    customer: contact(2),
    order: null,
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
    notes: null,
  },
];

export async function seed(tx: Tx): Promise<void> {
  for (const invoice of invoices) {
    await tx`
      insert into app.invoicing_invoices (id, customer_id, order_id, payment_terms_days, notes)
      values (${invoice.id}::uuid, ${invoice.customer}::uuid, ${invoice.order}::uuid,
        ${invoice.terms}, ${invoice.notes})
      on conflict (id) do nothing
    `;
    const [existing] = await tx<{ n: number }[]>`
      select count(*)::int as n from app.invoicing_invoice_lines where invoice_id = ${invoice.id}::uuid
    `;
    if ((existing?.n ?? 0) === 0) {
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
      for (const [index, line] of invoice.lines.entries()) {
        const amounts = lineAmounts({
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
    if (invoice.issued) {
      // The database issues it: number from the counter, due date, the customer's tax data.
      await tx`
        update app.invoicing_invoices set status = 'issued', issue_date = ${invoice.issued}::date
        where id = ${invoice.id}::uuid and status = 'draft'
      `;
    }
  }
}
