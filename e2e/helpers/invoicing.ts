// Database helpers of the invoicing e2e spec: a confirmed order with lines for a customer of the run
// (a system write, like the seeds), what an invoice looks like after the browser acted, and the
// removal of the invoices a run made (with their lines) before the sales helpers remove the orders
// and customers — as a system job. Local database only (DATABASE_URL).
import postgres from "postgres";

import { requireEnv } from "./env";

let sql: postgres.Sql | undefined;
function db(): postgres.Sql {
  sql ??= postgres(requireEnv("DATABASE_URL"), { prepare: false, max: 2, onnotice: () => {} });
  return sql;
}

export async function closeInvoicingDb(): Promise<void> {
  await sql?.end({ timeout: 5 });
  sql = undefined;
}

/** Ids of the minimal seed (modules/invoicing/seed.mts). */
export const seededInvoices = {
  issued: "6c1f0000-0000-4000-8000-000000000002",
  draft: "6c1f0000-0000-4000-8000-000000000004",
} as const;

export interface OrderLineSeed {
  readonly description: string;
  /** Decimal text. */
  readonly quantity: string;
  /** Cents. */
  readonly price: number;
  readonly rate: "iva21" | "iva10" | "iva4";
  readonly rateBp: number;
  /** Cents, as the sales totals compute them. */
  readonly net: number;
  readonly tax: number;
}

/** A confirmed order of `customerId` with free-text lines; returns its id. */
export async function seedConfirmedOrder(
  customerId: string,
  lines: readonly OrderLineSeed[],
): Promise<string> {
  return db().begin(async (tx) => {
    await tx`select set_config('app.actor_type', 'system', true)`;
    const [order] = await tx<{ id: string }[]>`
      insert into app.sales_orders (customer_id, status, confirmed_at)
      values (${customerId}::uuid, 'confirmed', now())
      returning id::text
    `;
    const id = (order as { id: string }).id;
    for (const [index, line] of lines.entries()) {
      await tx`
        insert into app.sales_order_lines (order_id, position, description, quantity, unit_price,
          tax_rate_id, tax_rate_bp, amount_net, amount_tax)
        values (${id}::uuid, ${index + 1}, ${line.description}, ${line.quantity}::numeric,
          ${line.price}, ${line.rate}, ${line.rateBp}, ${line.net}, ${line.tax})
      `;
    }
    return id;
  });
}

/** An invoice's status, number and order. */
export async function invoiceOf(
  id: string,
): Promise<{ status: string; number: string | null; order_id: string | null } | undefined> {
  const [row] = await db()<{ status: string; number: string | null; order_id: string | null }[]>`
    select status, number, order_id::text from app.invoicing_invoices where id = ${id}::uuid
  `;
  return row;
}

/** Removes the invoices (and their lines) of customers named with `tag`, and their numbers. */
export async function removeInvoicingRows(tag: string): Promise<void> {
  const pattern = `%${tag}%`;
  await db().begin(async (tx) => {
    await tx`select set_config('app.actor_type', 'system', true)`;
    await tx`delete from app.invoicing_invoice_lines where invoice_id in
      (select i.id from app.invoicing_invoices i join app.crm_contacts c on c.id = i.customer_id
        where c.name like ${pattern})`;
    await tx`delete from app.invoicing_invoices where customer_id in
      (select id from app.crm_contacts where name like ${pattern})`;
    // The numbers the run used go back with its invoices (DIRECTRICES 9.2): each counter at the
    // highest number still on an invoice, so the demo's next invoice follows its last one.
    await tx`
      update app.invoicing_series_counters c
      set last_number = coalesce((
        select max(i.number_seq) from app.invoicing_invoices i
        where i.series = c.series and i.number_year = c.year
      ), 0)
    `;
  });
}
