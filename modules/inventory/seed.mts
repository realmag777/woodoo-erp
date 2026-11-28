// Minimal seed of the inventory module for its own tests and for trying it out (DIRECTRICES 8.3):
// four categories and fifteen products of a hardware shop — thirteen stockable products (three
// T-shirts for the MCP showcase, stage 7b), two of them below their minimum, and two services —
// with Spanish names, prices in EUR (integer cents), the company's VAT rates (21, 10, 4 and
// 0 %), and their initial stock as `in` moves (stock is never a column, 3.5). The full demo
// (stage 9) follows it: ./demo-seed.mts, run at the end of `seed`. Idempotent: fixed ids,
// `on conflict do nothing`. Run by `npm run db:seed-modules` inside its system transaction
// (scripts/db/module-seeds.mts); the main warehouse comes from the migration.
import type { Tx } from "@/core/db";

import { seedDemo } from "./demo-seed.mts";

const id = (group: number, n: number) =>
  `7b${group}f0000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const MAIN_WAREHOUSE = "7b1f0000-0000-4000-8000-000000000001";

export const seedIds = {
  tools: id(2, 1),
  fixings: id(2, 2),
  garden: id(2, 3),
  shirts: id(2, 4),
  hammer: id(3, 1),
  screwdriver: id(3, 2),
  tape: id(3, 3),
  drill: id(3, 4),
  screws: id(3, 5),
  plugs: id(3, 6),
  nails: id(3, 7),
  cable: id(3, 8),
  seeds: id(3, 9),
  book: id(3, 10),
  assembly: id(3, 11),
  course: id(3, 12),
  shirtBasic: id(3, 13),
  shirtWork: id(3, 14),
  shirtLong: id(3, 15),
} as const;

/** The stockable products below their minimum (tests, the low-stock list). */
export const belowMinimum = [seedIds.screwdriver, seedIds.plugs] as const;

interface ProductSeed {
  readonly id: string;
  readonly sku: string;
  readonly name: string;
  readonly category: string | null;
  readonly kind: "product" | "service";
  readonly unit: string;
  readonly price: number;
  readonly cost: number | null;
  readonly tax: string;
  readonly minimum: string | null;
  /** Initial stock (decimal text), none for a service. */
  readonly stock: string | null;
  readonly description: string;
}

const products: readonly ProductSeed[] = [
  {
    id: seedIds.hammer,
    sku: "HER-001",
    name: "Martillo de carpintero 500 g",
    category: seedIds.tools,
    kind: "product",
    unit: "ud",
    price: 1495,
    cost: 620,
    tax: "iva21",
    minimum: "5",
    stock: "24",
    description: "Mango de fibra de vidrio antideslizante.",
  },
  {
    id: seedIds.screwdriver,
    sku: "HER-002",
    name: "Destornillador plano 6 mm",
    category: seedIds.tools,
    kind: "product",
    unit: "ud",
    price: 450,
    cost: 180,
    tax: "iva21",
    minimum: "10",
    stock: "6",
    description: "Punta imantada, acero al cromo-vanadio.",
  },
  {
    id: seedIds.tape,
    sku: "HER-003",
    name: "Cinta métrica 5 m",
    category: seedIds.tools,
    kind: "product",
    unit: "ud",
    price: 790,
    cost: 310,
    tax: "iva21",
    minimum: "4",
    stock: "15",
    description: "Carcasa de goma con freno automático.",
  },
  {
    id: seedIds.drill,
    sku: "HER-004",
    name: "Taladro percutor 750 W",
    category: seedIds.tools,
    kind: "product",
    unit: "ud",
    price: 8900,
    cost: 5200,
    tax: "iva21",
    minimum: "2",
    stock: "5",
    description: "Portabrocas de 13 mm y maletín.",
  },
  {
    id: seedIds.screws,
    sku: "FIJ-001",
    name: "Tornillos para madera 4x40 (caja de 200)",
    category: seedIds.fixings,
    kind: "product",
    unit: "ud",
    price: 675,
    cost: 240,
    tax: "iva21",
    minimum: "20",
    stock: "48",
    description: "Cabeza avellanada, acero zincado.",
  },
  {
    id: seedIds.plugs,
    sku: "FIJ-002",
    name: "Tacos de nailon 8 mm (bolsa de 100)",
    category: seedIds.fixings,
    kind: "product",
    unit: "ud",
    price: 320,
    cost: 110,
    tax: "iva21",
    minimum: "15",
    stock: "9",
    description: "Para ladrillo macizo y hormigón.",
  },
  {
    id: seedIds.nails,
    sku: "FIJ-003",
    name: "Clavos de acero 50 mm",
    category: seedIds.fixings,
    kind: "product",
    unit: "kg",
    price: 560,
    cost: 230,
    tax: "iva21",
    minimum: "10",
    stock: "35.5",
    description: "A granel, por kilo.",
  },
  {
    id: seedIds.cable,
    sku: "FIJ-004",
    name: "Cable de acero galvanizado 4 mm",
    category: seedIds.fixings,
    kind: "product",
    unit: "m",
    price: 115,
    cost: 45,
    tax: "iva21",
    minimum: "50",
    stock: "220",
    description: "Por metro, carga de rotura 1.200 kg.",
  },
  {
    id: seedIds.seeds,
    sku: "JAR-001",
    name: "Semillas de césped rústico 1 kg",
    category: seedIds.garden,
    kind: "product",
    unit: "ud",
    price: 990,
    cost: 410,
    tax: "iva10",
    minimum: "5",
    stock: "18",
    description: "Mezcla resistente a la sequía.",
  },
  {
    id: seedIds.book,
    sku: "JAR-002",
    name: "Guía práctica de bricolaje (libro)",
    category: seedIds.garden,
    kind: "product",
    unit: "ud",
    price: 1990,
    cost: 1150,
    tax: "iva4",
    minimum: "3",
    stock: "7",
    description: "240 páginas, ilustrado.",
  },
  {
    id: seedIds.assembly,
    sku: "SRV-001",
    name: "Montaje de muebles a domicilio",
    category: null,
    kind: "service",
    unit: "h",
    price: 3000,
    cost: null,
    tax: "iva21",
    minimum: null,
    stock: null,
    description: "Por hora, desplazamiento incluido en Valencia ciudad.",
  },
  {
    id: seedIds.course,
    sku: "SRV-002",
    name: "Curso de bricolaje básico",
    category: null,
    kind: "service",
    unit: "ud",
    price: 4500,
    cost: null,
    tax: "iva0",
    minimum: null,
    stock: null,
    description: "Taller de 4 horas en tienda; actividad formativa exenta.",
  },
  {
    id: seedIds.shirtBasic,
    sku: "CAM-001",
    name: "Camiseta básica de algodón",
    category: seedIds.shirts,
    kind: "product",
    unit: "ud",
    price: 1290,
    cost: 581,
    tax: "iva21",
    minimum: "5",
    stock: "40",
    description: "Algodón 100 %, cuello redondo.",
  },
  {
    id: seedIds.shirtWork,
    sku: "CAM-002",
    name: "Camiseta de trabajo reflectante",
    category: seedIds.shirts,
    kind: "product",
    unit: "ud",
    price: 1890,
    cost: 851,
    tax: "iva21",
    minimum: "5",
    stock: "25",
    description: "Bandas reflectantes en pecho y espalda.",
  },
  {
    id: seedIds.shirtLong,
    sku: "CAM-003",
    name: "Camiseta técnica de manga larga",
    category: seedIds.shirts,
    kind: "product",
    unit: "ud",
    price: 2190,
    cost: 986,
    tax: "iva21",
    minimum: "5",
    stock: "18",
    description: "Tejido transpirable de secado rápido.",
  },
];

// The products belong to nobody: the context (the demo users) is not needed.
export async function seed(tx: Tx): Promise<void> {
  const categories = [
    [seedIds.tools, "Herramientas"],
    [seedIds.fixings, "Tornillería y fijaciones"],
    [seedIds.garden, "Jardín y bricolaje"],
    [seedIds.shirts, "Camisetas"],
  ] as const;
  for (const [categoryId, name] of categories) {
    await tx`
      insert into app.inventory_categories (id, name)
      values (${categoryId}::uuid, ${name})
      on conflict (id) do nothing
    `;
  }

  for (const product of products) {
    await tx`
      insert into app.inventory_products
        (id, sku, name, category_id, kind, unit, sale_price, cost, tax_rate_id, active,
         min_stock, description)
      values (
        ${product.id}::uuid, ${product.sku}, ${product.name}, ${product.category}::uuid,
        ${product.kind}, ${product.unit}, ${product.price}, ${product.cost}, ${product.tax},
        true, ${product.minimum}::numeric, ${product.description}
      )
      on conflict (id) do nothing
    `;
  }

  // Initial stock: one `in` move per stockable product (fixed ids: a second run adds nothing).
  for (const [index, product] of products.entries()) {
    if (product.stock === null) continue;
    await tx`
      insert into app.inventory_stock_moves (id, product_id, warehouse_id, kind, quantity, reason)
      values (
        ${id(4, index + 1)}::uuid, ${product.id}::uuid, ${MAIN_WAREHOUSE}::uuid, 'in',
        ${product.stock}::numeric, 'Inventario inicial'
      )
      on conflict (id) do nothing
    `;
  }

  await seedDemo(tx);
}
