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

/** A category with `count` products named after it, all at `price` cents (a system write). */
export async function seedCategoryProducts(
  name: string,
  count: number,
  price: number,
): Promise<{ categoryId: string; ids: string[] }> {
  return db().begin(async (tx) => {
    await tx`select set_config('app.actor_type', 'system', true)`;
    const [category] = await tx<{ id: string }[]>`
      insert into app.inventory_categories (name) values (${name}) returning id::text
    `;
    const categoryId = (category as { id: string }).id;
    const rows = await tx<{ id: string }[]>`
      insert into app.inventory_products (sku, name, category_id, kind, unit, sale_price, tax_rate_id)
      select ${`${name.slice(0, 3).toUpperCase()}-${name.slice(-10)}-`} || lpad(n::text, 3, '0'),
        ${`${name} talla`} || ' ' || lpad(n::text, 3, '0'),
        ${categoryId}::uuid, 'product', 'ud', ${price}, 'iva21'
      from generate_series(1, ${count}) as n
      order by n
      returning id::text
    `;
    return { categoryId, ids: rows.map((row) => row.id) };
  }) as Promise<{ categoryId: string; ids: string[] }>;
}

/** Sale prices (cents) of products, by id. */
export async function salePrices(ids: readonly string[]): Promise<Map<string, number>> {
  const rows = await db()<{ id: string; sale_price: string }[]>`
    select id::text, sale_price::text from app.inventory_products where id in ${db()(ids)}
  `;
  return new Map(rows.map((row) => [row.id, Number(row.sale_price)]));
}

/** A product's stored values the grid edits. */
export async function productValues(id: string) {
  const [row] = await db()<
    { sale_price: string; cost: string | null; active: boolean; min_stock: string | null }[]
  >`
    select sale_price::text, cost::text, active, min_stock::text
    from app.inventory_products where id = ${id}
  `;
  return row;
}

/** The id of the last operation that changed a product (from the audit log). */
export async function lastOperationOf(productId: string): Promise<string | undefined> {
  const [row] = await db()<{ operation_id: string }[]>`
    select operation_id::text from app.core_audit_log
    where record_id = ${productId} and operation_id is not null
    order by id desc limit 1
  `;
  return row?.operation_id;
}

/** A colleague's write of a product's sale price (a system write: its version changes). */
export async function setSalePrice(id: string, cents: number): Promise<void> {
  await db().begin(async (tx) => {
    await tx`select set_config('app.actor_type', 'system', true)`;
    await tx`update app.inventory_products set sale_price = ${cents} where id = ${id}`;
  });
}

/** A custom field of the products (a system write; removed with `removeProductFields`). */
export async function createProductField(key: string, labels: { es: string; en: string }) {
  await db().begin(async (tx) => {
    await tx`select set_config('app.actor_type', 'system', true)`;
    await tx`
      insert into app.core_custom_fields (subject, key, type, labels)
      values ('inventory.product', ${key}, 'text', ${tx.json(labels)})
    `;
  });
}

/** Removes the products' custom fields `keys` and their values. */
export async function removeProductFields(keys: readonly string[]): Promise<void> {
  if (keys.length === 0) return;
  await db().begin(async (tx) => {
    await tx`select set_config('app.actor_type', 'system', true)`;
    for (const key of keys) {
      await tx`update app.inventory_products set custom = custom - ${key}::text where custom ? ${key}::text`;
    }
    await tx`
      delete from app.core_custom_fields where subject = 'inventory.product' and key in ${tx(keys)}
    `;
  });
}
