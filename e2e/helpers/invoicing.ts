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
  /** Issued and paid (F<year>-0004). */
  issued: "6c1f0000-0000-4000-8000-000000000002",
  draft: "6c1f0000-0000-4000-8000-000000000004",
  /** Issued, unpaid, past its due date (F<year>-0001). */
  overdue: "6c1f0000-0000-4000-8000-000000000005",
  /** The rectifying invoice (R<year>-0001) of a cancelled one. */
  rectifying: "6c1f0000-0000-4000-8000-000000000007",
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

/**
 * A confirmed order partly delivered: its lines, and one validated delivery note with the given
 * quantities (decimal text, by line index; "0" leaves a line out). System writes, like the seeds.
 */
export async function seedPartlyDeliveredOrder(
  customerId: string,
  lines: readonly OrderLineSeed[],
  delivered: readonly string[],
): Promise<string> {
  const id = await seedConfirmedOrder(customerId, lines);
  await db().begin(async (tx) => {
    await tx`select set_config('app.actor_type', 'system', true)`;
    const orderLines = await tx<{ id: string; description: string }[]>`
      select id::text, description from app.sales_order_lines where order_id = ${id}::uuid
      order by position
    `;
    const [note] = await tx<{ id: string }[]>`
      insert into app.sales_deliveries (order_id, status, validated_at)
      values (${id}::uuid, 'validated', now()) returning id::text
    `;
    for (const [index, line] of orderLines.entries()) {
      const quantity = delivered[index] ?? "0";
      if (Number(quantity) <= 0) continue;
      await tx`
        insert into app.sales_delivery_lines (delivery_id, order_line_id, description, quantity)
        values (${note?.id as string}::uuid, ${line.id}::uuid, ${line.description},
          ${quantity}::numeric)
      `;
    }
    await tx`update app.sales_orders set status = 'partially_delivered' where id = ${id}::uuid`;
  });
  return id;
}

/**
 * An issued manual invoice of `customerId` with these lines (all at 21 %), numbered by the database
 * as a system job would issue it; returns its id.
 */
export async function seedIssuedInvoice(
  customerId: string,
  lines: readonly {
    description: string;
    quantity: string;
    price: number;
    net: number;
    tax: number;
  }[],
): Promise<string> {
  return db().begin(async (tx) => {
    await tx`select set_config('app.actor_type', 'system', true)`;
    const [invoice] = await tx<{ id: string }[]>`
      insert into app.invoicing_invoices (customer_id, payment_terms_days)
      values (${customerId}::uuid, 30) returning id::text
    `;
    const id = (invoice as { id: string }).id;
    for (const [index, line] of lines.entries()) {
      await tx`
        insert into app.invoicing_invoice_lines (invoice_id, position, description, quantity,
          unit_price, tax_rate_id, tax_rate_bp, amount_net, amount_tax)
        values (${id}::uuid, ${index + 1}, ${line.description}, ${line.quantity}::numeric,
          ${line.price}, 'iva21', 2100, ${line.net}, ${line.tax})
      `;
    }
    await tx`update app.invoicing_invoices set status = 'issued' where id = ${id}::uuid`;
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

/** Removes the invoices (lines, payments) of customers named with `tag`, and their numbers. */
export async function removeInvoicingRows(tag: string): Promise<void> {
  const pattern = `%${tag}%`;
  await db().begin(async (tx) => {
    await tx`select set_config('app.actor_type', 'system', true)`;
    const [found] = await tx<{ ids: string[] }[]>`
      select array(select i.id::text from app.invoicing_invoices i join app.crm_contacts c
        on c.id = i.customer_id where c.name like ${pattern}) as ids
    `;
    // (A list never empty: postgres.js sends no type for an empty one.)
    const ids = found?.ids.length ? found.ids : ["00000000-0000-4000-8000-000000000000"];
    await tx`delete from app.invoicing_payments where invoice_id = any(${ids}::uuid[])`;
    await tx`delete from app.invoicing_invoice_lines where invoice_id = any(${ids}::uuid[])`;
    // Rectifying invoices first: they point at the invoices they correct.
    await tx`delete from app.invoicing_invoices where kind = 'rectifying' and id = any(${ids}::uuid[])`;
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
    await tx`delete from app.invoicing_series_counters where last_number = 0`;
  });
}

/**
 * An invoice's computed state (paid, overdue…) and what is still due (negative: to give back to
 * the customer), as the database says.
 */
export async function stateOf(id: string): Promise<{ state: string; due: number } | undefined> {
  const [row] = await db()<{ state: string; due: string }[]>`
    select app.invoicing_state(id) as state, app.invoicing_amount_due(id)::text as due
    from app.invoicing_invoices where id = ${id}::uuid
  `;
  return row ? { state: row.state, due: Number(row.due) } : undefined;
}

/** What the dashboard widgets should show (cents), computed straight from the tables. */
export async function widgetFigures(): Promise<{ unpaid: number; month: number }> {
  const [row] = await db()<{ unpaid: string; month: string }[]>`
    select
      coalesce(sum(app.invoicing_amount_due(i.id)) filter (where i.kind = 'normal'
        and i.status = 'issued' and app.invoicing_amount_due(i.id) > 0), 0)::text as unpaid,
      coalesce(sum(app.invoicing_invoice_net(i.id)) filter (where i.status <> 'draft'
        and date_trunc('month', i.issue_date)
          = date_trunc('month', (now() at time zone 'Europe/Madrid'))), 0)::text as month
    from app.invoicing_invoices i where i.deleted_at is null
  `;
  return { unpaid: Number(row?.unpaid ?? 0), month: Number(row?.month ?? 0) };
}
