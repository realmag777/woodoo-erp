// Minimal seed of the sales module for its own tests and for trying it out (DIRECTRICES 8.3): six
// quotations and orders of the hardware shop, one in each status — draft, sent, confirmed,
// partially delivered, delivered, cancelled — and three delivery notes: two validated (one of them
// partial) and a draft with the rest. Stock follows them as moves: orders from confirmed on hold
// their stockable products reserved (`reservation` moves whose source is the order), validated
// notes take them out (`out` moves of the note, and `release` moves of the order). Customers of the
// crm seed, products of the inventory seed, Spanish descriptions, EUR, amounts computed by the
// module's totals. The full demo (stage 9, ./demo-seed.mts) is appended to the lists. Idempotent:
// fixed ids, `on conflict do nothing`. Run by `npm run db:seed-modules` inside its system transaction
// (scripts/db/module-seeds.mts), after crm and inventory; the numbers come from the database
// (P<year>-0001…, A<year>-0001…, in the order below).
import type { Tx } from "@/core/db";

import { demoDeliveries, demoOrders, demoServices } from "./demo-seed.mts";
import { lineAmounts } from "./lib/totals";

/** What the seed script hands over: the demo users' ids by e-mail. */
export interface SeedContext {
  readonly users: ReadonlyMap<string, string>;
}

const id = (group: number, n: number) =>
  `5a${group}f0000-0000-4000-8000-${String(n).padStart(12, "0")}`;

export const seedIds = {
  draftHotel: id(1, 1),
  confirmedTaller: id(1, 2),
  sentLevante: id(1, 3),
  partialLevante: id(1, 4),
  deliveredAna: id(1, 5),
  cancelledJorge: id(1, 6),
  deliveryLevanteFirst: id(4, 1),
  deliveryLevanteRest: id(4, 2),
  deliveryAna: id(4, 3),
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
const services = new Set<string>([products.assembly, products.course, ...demoServices]);
const MAIN_WAREHOUSE = "7b1f0000-0000-4000-8000-000000000001";

const rates = { iva21: 2100, iva10: 1000, iva4: 400, iva0: 0 } as const;

export interface LineSeed {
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

export type OrderStatus =
  "draft" | "sent" | "confirmed" | "partially_delivered" | "delivered" | "cancelled";

export interface OrderSeed {
  readonly id: string;
  readonly customer: string;
  readonly status: OrderStatus;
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

const minimalOrders: readonly OrderSeed[] = [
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
    id: seedIds.confirmedTaller,
    customer: customers.ruiz,
    status: "confirmed",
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
    id: seedIds.partialLevante,
    customer: customers.levante,
    status: "partially_delivered",
    date: "2026-11-05",
    validUntil: null,
    notes: null,
    lines: [
      line(products.drill, "Taladro percutor 750 W", "1", 8900, "iva21"),
      line(products.cable, "Cable de acero galvanizado 4 mm", "30", 115, "iva21"),
    ],
  },
  {
    id: seedIds.deliveredAna,
    customer: customers.ana,
    status: "delivered",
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

// The full demo (stage 9) after them: numbers and stock follow the same way.
const orders: readonly OrderSeed[] = [...minimalOrders, ...demoOrders];

/** The order line of `orders[order].lines[index]` (fixed ids). */
const orderLineId = (order: number, index: number) => id(2, order * 10 + index + 1);

export interface DeliverySeed {
  readonly id: string;
  /** Index in `orders`. */
  readonly order: number;
  readonly status: "draft" | "validated";
  readonly date: string;
  /** Index of the order line and the quantity delivered (decimal text). */
  readonly lines: readonly (readonly [index: number, quantity: string])[];
}

const minimalDeliveries: readonly DeliverySeed[] = [
  {
    id: seedIds.deliveryLevanteFirst,
    order: 3,
    status: "validated",
    date: "2026-11-10",
    lines: [
      [0, "1"],
      [1, "20"],
    ],
  },
  {
    id: seedIds.deliveryLevanteRest,
    order: 3,
    status: "draft",
    date: "2026-11-20",
    lines: [[1, "10"]],
  },
  {
    id: seedIds.deliveryAna,
    order: 4,
    status: "validated",
    date: "2026-11-12",
    lines: [
      [0, "2"],
      [1, "3"],
      [2, "1"],
    ],
  },
];
const deliveries: readonly DeliverySeed[] = [...minimalDeliveries, ...demoDeliveries];

/** Thousandths or hundredths of a decimal text (seed values are exact). */
const units = (text: string, factor: number) => Math.round(Number(text) * factor);

const holdsStock = (status: OrderStatus) =>
  status === "confirmed" || status === "partially_delivered" || status === "delivered";

async function numberOf(tx: Tx, table: "sales_orders" | "sales_deliveries", rowId: string) {
  const [row] =
    table === "sales_orders"
      ? await tx<
          { number: string }[]
        >`select number from app.sales_orders where id = ${rowId}::uuid`
      : await tx<
          { number: string }[]
        >`select number from app.sales_deliveries where id = ${rowId}::uuid`;
  return row?.number ?? rowId;
}

/** One stock move of the main warehouse (a system write, fixed id). */
async function move(
  tx: Tx,
  values: {
    id: string;
    product: string;
    kind: "reservation" | "release" | "out";
    quantity: string;
    reason: string;
    source: readonly [subject: string, id: string];
  },
): Promise<void> {
  const signed = values.kind === "reservation" ? values.quantity : `-${values.quantity}`;
  await tx`
    insert into app.inventory_stock_moves
      (id, product_id, warehouse_id, kind, quantity, reason, source_subject, source_id)
    values (
      ${values.id}::uuid, ${values.product}::uuid, ${MAIN_WAREHOUSE}::uuid, ${values.kind},
      ${signed}::numeric, ${values.reason}, ${values.source[0]}, ${values.source[1]}::uuid
    )
    on conflict (id) do nothing
  `;
}

export async function seed(tx: Tx, { users }: SeedContext): Promise<void> {
  const salesperson = users.get("ventas@woodoo.test") ?? null;
  for (const [orderIndex, order] of orders.entries()) {
    await tx`
      insert into app.sales_orders
        (id, customer_id, status, quotation_date, valid_until, confirmed_at, salesperson_id, notes)
      values (
        ${order.id}::uuid, ${order.customer}::uuid, ${order.status}, ${order.date}::date,
        ${order.validUntil}::date,
        ${holdsStock(order.status) ? `${order.date}T10:00:00Z` : null}::timestamptz,
        ${salesperson}::uuid, ${order.notes}
      )
      on conflict (id) do nothing
    `;
    const reference = await numberOf(tx, "sales_orders", order.id);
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
          ${orderLineId(orderIndex, lineIndex)}::uuid, ${order.id}::uuid, ${lineIndex + 1},
          ${seeded.product}::uuid, ${seeded.description}, ${seeded.quantity}::numeric,
          ${seeded.price}, ${seeded.discount}::numeric, ${seeded.rate}, ${rates[seeded.rate]},
          ${amounts.net}, ${amounts.tax}
        )
        on conflict (id) do nothing
      `;
      // From confirmed on, an order holds its stockable products reserved.
      if (holdsStock(order.status) && seeded.product !== null && !services.has(seeded.product)) {
        await move(tx, {
          id: id(3, orderIndex * 10 + lineIndex + 1),
          product: seeded.product,
          kind: "reservation",
          quantity: seeded.quantity,
          reason: reference,
          source: ["sales.order", order.id],
        });
      }
    }
  }

  for (const [deliveryIndex, delivery] of deliveries.entries()) {
    const order = orders[delivery.order] as OrderSeed;
    await tx`
      insert into app.sales_deliveries (id, order_id, status, validated_at, created_at)
      values (
        ${delivery.id}::uuid, ${order.id}::uuid, ${delivery.status},
        ${delivery.status === "validated" ? `${delivery.date}T16:00:00Z` : null}::timestamptz,
        ${`${delivery.date}T09:00:00Z`}::timestamptz
      )
      on conflict (id) do nothing
    `;
    const reference = await numberOf(tx, "sales_deliveries", delivery.id);
    for (const [position, [lineIndex, quantity]] of delivery.lines.entries()) {
      const seeded = order.lines[lineIndex] as LineSeed;
      const n = deliveryIndex * 10 + position + 1;
      await tx`
        insert into app.sales_delivery_lines (id, delivery_id, order_line_id, description, quantity)
        values (
          ${id(5, n)}::uuid, ${delivery.id}::uuid, ${orderLineId(delivery.order, lineIndex)}::uuid,
          ${seeded.description}, ${quantity}::numeric
        )
        on conflict (id) do nothing
      `;
      // A validated note: the goods left (an `out` move of the note) and the order's reservation
      // of them ended (a `release` move of the order).
      if (delivery.status === "validated" && seeded.product && !services.has(seeded.product)) {
        await move(tx, {
          id: id(6, n),
          product: seeded.product,
          kind: "out",
          quantity,
          reason: reference,
          source: ["sales.delivery", delivery.id],
        });
        await move(tx, {
          id: id(7, n),
          product: seeded.product,
          kind: "release",
          quantity,
          reason: reference,
          source: ["sales.order", order.id],
        });
      }
    }
  }
}
