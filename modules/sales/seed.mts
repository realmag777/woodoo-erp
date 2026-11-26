// Minimal seed of the sales module for its own tests and for trying it out (DIRECTRICES 8.3): six
// quotations and orders of the hardware shop across the statuses of stage 5a — two drafts, one
// sent, two confirmed (with their stock reserved, as `reservation` moves whose source is the
// order) and one cancelled — for customers of the crm seed and products of the inventory seed,
// Spanish descriptions, EUR, amounts computed by the module's totals. Stage 9 extends it to the
// full demo. Idempotent: fixed ids, `on conflict do nothing`. Run by `npm run db:seed-modules`
// inside its system transaction (scripts/db/seed-modules.mts), after crm and inventory; the
// numbers come from the database (P<year>-0001…, in the order below).
import type { Tx } from "@/core/db";

import { lineAmounts } from "./lib/totals";

/** What the seed script hands over: the demo users' ids by e-mail. */
export interface SeedContext {
  readonly users: ReadonlyMap<string, string>;
}

const id = (group: number, n: number) =>
  `5a${group}f0000-0000-4000-8000-${String(n).padStart(12, "0")}`;

export const seedIds = {
  draftHotel: id(1, 1),
  draftTaller: id(1, 2),
  sentLevante: id(1, 3),
  confirmedLevante: id(1, 4),
  confirmedAna: id(1, 5),
  cancelledJorge: id(1, 6),
} as const;

// The crm and inventory seeds' fixed ids (modules/crm/seed.mts, modules/inventory/seed.mts).
const contact = (n: number) => `6a1f1000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const product = (n: number) => `7b3f0000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const customers = {
  levante: contact(1),
  ruiz: contact(2),
  marAzul: contact(3),
  ana: contact(11),
  jorge: contact(12),
} as const;
const products = {
  hammer: product(1),
  tape: product(3),
  drill: product(4),
  screws: product(5),
  nails: product(7),
  cable: product(8),
  seeds: product(9),
  book: product(10),
  assembly: product(11),
  course: product(12),
} as const;
const MAIN_WAREHOUSE = "7b1f0000-0000-4000-8000-000000000001";

const rates = { iva21: 2100, iva10: 1000, iva4: 400, iva0: 0 } as const;

interface LineSeed {
  readonly product: string | null;
  readonly description: string;
  /** Decimal text. */
  readonly quantity: string;
  /** Cents. */
  readonly price: number;
  /** Percent, decimal text. */
  readonly discount: string;
  readonly rate: keyof typeof rates;
}

interface OrderSeed {
  readonly id: string;
  readonly customer: string;
  readonly status: "draft" | "sent" | "confirmed" | "cancelled";
  readonly date: string;
  readonly validUntil: string | null;
  readonly notes: string | null;
  readonly lines: readonly LineSeed[];
}

const line = (
  productId: string | null,
  description: string,
  quantity: string,
  price: number,
  rate: keyof typeof rates,
  discount = "0",
): LineSeed => ({ product: productId, description, quantity, price, discount, rate });

const orders: readonly OrderSeed[] = [
  {
    id: seedIds.draftHotel,
    customer: customers.marAzul,
    status: "draft",
    date: "2026-11-18",
    validUntil: "2026-12-18",
    notes: "Jardines de la terraza del hotel.",
    lines: [
      line(products.seeds, "Semillas de césped rústico 1 kg", "4", 990, "iva10"),
      line(products.assembly, "Montaje de muebles a domicilio", "2", 3000, "iva21"),
      line(null, "Transporte a Gandía", "1", 2500, "iva21"),
    ],
  },
  {
    id: seedIds.draftTaller,
    customer: customers.ruiz,
    status: "draft",
    date: "2026-11-20",
    validUntil: null,
    notes: null,
    lines: [
      line(products.screws, "Tornillos para madera 4x40 (caja de 200)", "6", 675, "iva21", "10"),
      line(products.nails, "Clavos de acero 50 mm", "2.5", 560, "iva21"),
    ],
  },
  {
    id: seedIds.sentLevante,
    customer: customers.levante,
    status: "sent",
    date: "2026-11-12",
    validUntil: "2026-12-12",
    notes: "Reforma de oficinas, segunda fase.",
    lines: [
      line(products.hammer, "Martillo de carpintero 500 g", "4", 1495, "iva21"),
      line(products.tape, "Cinta métrica 5 m", "2", 790, "iva21", "5"),
      line(products.book, "Guía práctica de bricolaje (libro)", "1", 1990, "iva4"),
    ],
  },
  {
    id: seedIds.confirmedLevante,
    customer: customers.levante,
    status: "confirmed",
    date: "2026-11-05",
    validUntil: null,
    notes: null,
    lines: [
      line(products.drill, "Taladro percutor 750 W", "1", 8900, "iva21"),
      line(products.cable, "Cable de acero galvanizado 4 mm", "30", 115, "iva21"),
    ],
  },
  {
    id: seedIds.confirmedAna,
    customer: customers.ana,
    status: "confirmed",
    date: "2026-11-09",
    validUntil: null,
    notes: "Recoge en tienda.",
    lines: [
      line(products.hammer, "Martillo de carpintero 500 g", "2", 1495, "iva21"),
      line(products.seeds, "Semillas de césped rústico 1 kg", "3", 990, "iva10"),
      line(products.course, "Curso de bricolaje básico", "1", 4500, "iva0"),
    ],
  },
  {
    id: seedIds.cancelledJorge,
    customer: customers.jorge,
    status: "cancelled",
    date: "2026-11-02",
    validUntil: null,
    notes: "El cliente lo compró en otra tienda.",
    lines: [line(products.tape, "Cinta métrica 5 m", "1", 790, "iva21")],
  },
];

/** Thousandths or hundredths of a decimal text (seed values are exact). */
const units = (text: string, factor: number) => Math.round(Number(text) * factor);

export async function seed(tx: Tx, { users }: SeedContext): Promise<void> {
  const salesperson = users.get("ventas@woodoo.test") ?? null;
  for (const [orderIndex, order] of orders.entries()) {
    await tx`
      insert into app.sales_orders
        (id, customer_id, status, quotation_date, valid_until, confirmed_at, salesperson_id, notes)
      values (
        ${order.id}::uuid, ${order.customer}::uuid, ${order.status}, ${order.date}::date,
        ${order.validUntil}::date,
        ${order.status === "confirmed" ? `${order.date}T10:00:00Z` : null}::timestamptz,
        ${salesperson}::uuid, ${order.notes}
      )
      on conflict (id) do nothing
    `;
    const [row] = await tx<{ number: string }[]>`
      select number from app.sales_orders where id = ${order.id}::uuid
    `;
    const reference = row?.number ?? order.id;
    for (const [lineIndex, seeded] of order.lines.entries()) {
      const amounts = lineAmounts({
        quantity: units(seeded.quantity, 1000),
        unitPrice: seeded.price,
        discount: units(seeded.discount, 100),
        rateBp: rates[seeded.rate],
      });
      await tx`
        insert into app.sales_order_lines
          (id, order_id, position, product_id, description, quantity, unit_price, discount,
           tax_rate_id, tax_rate_bp, amount_net, amount_tax)
        values (
          ${id(2, orderIndex * 10 + lineIndex + 1)}::uuid, ${order.id}::uuid, ${lineIndex + 1},
          ${seeded.product}::uuid, ${seeded.description}, ${seeded.quantity}::numeric,
          ${seeded.price}, ${seeded.discount}::numeric, ${seeded.rate}, ${rates[seeded.rate]},
          ${amounts.net}, ${amounts.tax}
        )
        on conflict (id) do nothing
      `;
      // A confirmed order holds its stockable products reserved (services have no stock).
      const stocked =
        seeded.product !== null &&
        seeded.product !== products.assembly &&
        seeded.product !== products.course;
      if (order.status === "confirmed" && stocked) {
        await tx`
          insert into app.inventory_stock_moves
            (id, product_id, warehouse_id, kind, quantity, reason, source_subject, source_id)
          values (
            ${id(3, orderIndex * 10 + lineIndex + 1)}::uuid, ${seeded.product}::uuid,
            ${MAIN_WAREHOUSE}::uuid, 'reservation', ${seeded.quantity}::numeric, ${reference},
            'sales.order', ${order.id}::uuid
          )
          on conflict (id) do nothing
        `;
      }
    }
  }
}
