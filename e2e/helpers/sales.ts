// Database helpers of the sales e2e spec: a customer and products of the run (system writes, like
// the seeds), what stock and the order look like after the browser acted, and the removal of what
// a run created — the orders of its customers (with their lines and delivery notes), the stock
// moves of its products and documents,
// the products and the customers — as a system job. Local database only (DATABASE_URL).
import postgres from "postgres";

import { requireEnv } from "./env";

let sql: postgres.Sql | undefined;
function db(): postgres.Sql {
  sql ??= postgres(requireEnv("DATABASE_URL"), { prepare: false, max: 2, onnotice: () => {} });
  return sql;
}

export async function closeSalesDb(): Promise<void> {
  await sql?.end({ timeout: 5 });
  sql = undefined;
}

/** Ids of the minimal seed (modules/sales/seed.mts). */
export const seededOrders = {
  sent: "5a1f0000-0000-4000-8000-000000000003",
  partial: "5a1f0000-0000-4000-8000-000000000004",
} as const;

/** The seed's delivery notes: a validated one and the draft with the rest. */
export const seededDeliveries = {
  validated: "5a4f0000-0000-4000-8000-000000000001",
  draft: "5a4f0000-0000-4000-8000-000000000002",
} as const;

/** A company with a NIF (a system write); returns its id. */
export async function seedCustomer(name: string, taxId: string): Promise<string> {
  return db().begin(async (tx) => {
    await tx`select set_config('app.actor_type', 'system', true)`;
    const [row] = await tx<{ id: string }[]>`
      insert into app.crm_contacts (kind, name, tax_id) values ('company', ${name}, ${taxId})
      returning id::text
    `;
    return (row as { id: string }).id;
  });
}

/** A product with stock in the main warehouse (a system write); returns its id. */
export async function seedSaleProduct(
  name: string,
  values: { price: number; tax: string; stock: number },
): Promise<string> {
  return db().begin(async (tx) => {
    await tx`select set_config('app.actor_type', 'system', true)`;
    const [row] = await tx<{ id: string }[]>`
      insert into app.inventory_products (sku, name, kind, unit, sale_price, tax_rate_id)
      values (${`E2E-${Math.random().toString(36).slice(2, 10)}`}, ${name}, 'product', 'ud',
        ${values.price}, ${values.tax})
      returning id::text
    `;
    const id = (row as { id: string }).id;
    await tx`
      insert into app.inventory_stock_moves (product_id, warehouse_id, kind, quantity, reason)
      values (${id}::uuid, '7b1f0000-0000-4000-8000-000000000001'::uuid, 'in', ${values.stock},
        'Inventario inicial')
    `;
    return id;
  });
}

/** Reserved stock of a product (decimal text). */
export async function reservedOf(productId: string): Promise<string> {
  const [row] = await db()<{ reserved: string | null }[]>`
    select coalesce(sum(quantity) filter (where kind in ('reservation', 'release')), 0)::numeric(12, 3)::text
      as reserved
    from app.inventory_stock_moves where product_id = ${productId}::uuid
  `;
  return row?.reserved ?? "0";
}

/** An order's status and number. */
export async function orderOf(id: string): Promise<{ status: string; number: string } | undefined> {
  const [row] = await db()<{ status: string; number: string }[]>`
    select status, number from app.sales_orders where id = ${id}::uuid
  `;
  return row;
}

/** The number of a seeded order (assigned by the database at seed time). */
export async function numberOf(id: string): Promise<string> {
  return (await orderOf(id))?.number ?? "";
}

/** Removes what a run created: orders of customers named with `tag`, products with `tag`. */
export async function removeSalesRows(tag: string): Promise<void> {
  const pattern = `%${tag}%`;
  await db().begin(async (tx) => {
    await tx`select set_config('app.actor_type', 'system', true)`;
    const [found] = await tx<{ products: string[]; orders: string[] }[]>`
      select
        array(select id::text from app.inventory_products where name like ${pattern}) as products,
        array(select o.id::text from app.sales_orders o join app.crm_contacts c
          on c.id = o.customer_id where c.name like ${pattern}) as orders
    `;
    const products = found?.products ?? [];
    const orders = found?.orders ?? [];
    const [notes] = await tx<{ ids: string[] }[]>`
      select array(select id::text from app.sales_deliveries where order_id = any(${orders}::uuid[]))
        as ids
    `;
    const deliveries = notes?.ids ?? [];
    const sources = [...orders, ...deliveries];
    await tx`delete from app.inventory_stock_moves where reverses_move_id is not null
      and (product_id = any(${products}::uuid[]) or source_id = any(${sources}::uuid[]))`;
    await tx`delete from app.inventory_stock_moves where product_id = any(${products}::uuid[])
      or source_id = any(${sources}::uuid[])`;
    await tx`delete from app.sales_delivery_lines where delivery_id = any(${deliveries}::uuid[])`;
    await tx`delete from app.sales_deliveries where id = any(${deliveries}::uuid[])`;
    await tx`delete from app.sales_order_lines where order_id = any(${orders}::uuid[])`;
    await tx`delete from app.sales_orders where id = any(${orders}::uuid[])`;
    await tx`delete from app.inventory_products where name like ${pattern}`;
    await tx`delete from app.crm_contacts where name like ${pattern}`;
  });
}

/**
 * A draft order of `customerId` with one line of `productId` (system writes, as the seed);
 * returns the order's and the line's ids.
 */
export async function seedDraftOrder(
  customerId: string,
  line: { productId: string; description: string; quantity: string; price: number },
): Promise<{ orderId: string; lineId: string }> {
  return db().begin(async (tx) => {
    await tx`select set_config('app.actor_type', 'system', true)`;
    const [order] = await tx<{ id: string }[]>`
      insert into app.sales_orders (customer_id) values (${customerId}::uuid) returning id::text
    `;
    const orderId = (order as { id: string }).id;
    const net = Math.round(Number(line.quantity) * line.price);
    const [row] = await tx<{ id: string }[]>`
      insert into app.sales_order_lines
        (order_id, position, product_id, description, quantity, unit_price, discount,
         tax_rate_id, tax_rate_bp, amount_net, amount_tax)
      values (${orderId}::uuid, 1, ${line.productId}::uuid, ${line.description},
        ${line.quantity}::numeric, ${line.price}, 0, 'iva21', 2100, ${net},
        ${Math.round(net * 0.21)})
      returning id::text
    `;
    return { orderId, lineId: (row as { id: string }).id };
  });
}

/** Changes a draft order's customer and its line's quantity (system writes: audited). */
export async function changeDraftOrder(
  ids: { orderId: string; lineId: string },
  values: { customerId: string; quantity: string },
): Promise<void> {
  await db().begin(async (tx) => {
    await tx`select set_config('app.actor_type', 'system', true)`;
    await tx`update app.sales_orders set customer_id = ${values.customerId}::uuid
      where id = ${ids.orderId}::uuid`;
    await tx`update app.sales_order_lines set quantity = ${values.quantity}::numeric
      where id = ${ids.lineId}::uuid`;
  });
}
