// Database helpers of the inventory e2e specs: what a run created (products whose name holds the
// run tag, their moves, categories) is removed afterwards as a system job (the tables are audited;
// stock moves are append-only, and only a system job may delete them), and the stock moves of a
// product are read back to check what the browser did. Local database only (DATABASE_URL).
import postgres from "postgres";

import { requireEnv } from "./env";

let sql: postgres.Sql | undefined;
function db(): postgres.Sql {
  sql ??= postgres(requireEnv("DATABASE_URL"), { prepare: false, max: 2, onnotice: () => {} });
  return sql;
}

export async function closeInventoryDb(): Promise<void> {
  await sql?.end({ timeout: 5 });
  sql = undefined;
}

/** Ids of the minimal seed (modules/inventory/seed.mts). */
export const seededProducts = {
  hammer: { id: "7b3f0000-0000-4000-8000-000000000001", name: "Martillo de carpintero 500 g" },
  screwdriver: { id: "7b3f0000-0000-4000-8000-000000000002", name: "Destornillador plano 6 mm" },
  plugs: {
    id: "7b3f0000-0000-4000-8000-000000000006",
    name: "Tacos de nailon 8 mm (bolsa de 100)",
  },
} as const;

/** Removes the products (with their moves) and categories whose name holds `tag`. */
export async function removeInventoryRows(tag: string): Promise<void> {
  const pattern = `%${tag}%`;
  await db().begin(async (tx) => {
    await tx`select set_config('app.actor_type', 'system', true)`;
    await tx`delete from app.inventory_stock_moves where reverses_move_id is not null
      and product_id in (select id from app.inventory_products where name like ${pattern})`;
    await tx`delete from app.inventory_stock_moves
      where product_id in (select id from app.inventory_products where name like ${pattern})`;
    await tx`delete from app.inventory_products where name like ${pattern}`;
    await tx`delete from app.inventory_categories where name like ${pattern}`;
  });
}

/** Creates a product with initial stock (a system write, like the seed); returns its id. */
export async function seedProduct(
  name: string,
  options: { stock?: number; minimum?: number | null } = {},
): Promise<string> {
  return db().begin(async (tx) => {
    await tx`select set_config('app.actor_type', 'system', true)`;
    const [row] = await tx<{ id: string }[]>`
      insert into app.inventory_products (sku, name, kind, unit, sale_price, tax_rate_id, min_stock)
      values (${`E2E-${name.slice(-12)}-${Math.random().toString(36).slice(2, 6)}`}, ${name},
        'product', 'ud', 1500, 'iva21', ${options.minimum ?? null})
      returning id::text
    `;
    const id = (row as { id: string }).id;
    if (options.stock) {
      await tx`
        insert into app.inventory_stock_moves (product_id, warehouse_id, kind, quantity, reason)
        values (${id}, '7b1f0000-0000-4000-8000-000000000001', 'in', ${options.stock},
          'Inventario inicial')
      `;
    }
    return id;
  }) as Promise<string>;
}

export interface MoveRow {
  readonly kind: string;
  readonly quantity: string;
  readonly reason: string;
  readonly reverses: boolean;
}

/** The moves of a product, oldest first. */
export async function movesOf(productId: string): Promise<MoveRow[]> {
  return db()<MoveRow[]>`
    select kind, quantity::text, reason, reverses_move_id is not null as reverses
    from app.inventory_stock_moves where product_id = ${productId}
    order by created_at, id
  `;
}

/** On hand of a product (decimal text). */
export async function onHand(productId: string): Promise<string> {
  const [row] = await db()<{ on_hand: string }[]>`
    select app.inventory_on_hand(${productId}::uuid, 'product')::text as on_hand
  `;
  return row?.on_hand ?? "0";
}

/** The stored image object name of a product, or null. */
export async function imageOf(productId: string): Promise<string | null> {
  const [row] = await db()<{ image_path: string | null }[]>`
    select image_path from app.inventory_products where id = ${productId}
  `;
  return row?.image_path ?? null;
}
