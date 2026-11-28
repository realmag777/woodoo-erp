// The demo seed (stage 9a; DIRECTRICES 8.3, 9.2): `npm run db:seed` may run again on a seeded
// database without adding anything — the module seeds and the demo history are run twice more
// here and every count stays the same — and invoice numbering stays gap-free (each series'
// counter is its highest issued number, and the numbers follow the issue dates). Also the shape
// of the demo the README promises: twenty customers, forty products in five categories, at least
// fifteen deals, orders in every status, the three kinds of actor in the history.
// Exclusive project: the seed writes the shared demo data every other test reads.
import { afterAll, describe, expect, it } from "vitest";

import { closeDb } from "@/core/db";
import { runModuleSeeds } from "@/scripts/db/module-seeds.mts";
import { asSystem, closeFixtureDb, skipDb } from "@/tests/helpers/db";

// Every table the seeds and the history write, counted whole.
const tables = [
  "app.crm_contacts",
  "app.crm_deals",
  "app.crm_activities",
  "app.inventory_categories",
  "app.inventory_products",
  "app.inventory_stock_moves",
  "app.sales_orders",
  "app.sales_order_lines",
  "app.sales_deliveries",
  "app.sales_delivery_lines",
  "app.invoicing_invoices",
  "app.invoicing_invoice_lines",
  "app.invoicing_payments",
  "app.invoicing_series_counters",
  "app.core_custom_fields",
  "app.core_access_keys",
  "app.core_notes",
  "app.core_operations",
  "app.core_audit_log",
] as const;

async function counts(): Promise<Record<string, number>> {
  return asSystem(async (tx) => {
    const result: Record<string, number> = {};
    for (const table of tables) {
      const [row] = await tx<{ n: number }[]>`select count(*)::int as n from ${tx.unsafe(table)}`;
      result[table] = row?.n ?? 0;
    }
    return result;
  });
}

describe.skipIf(skipDb)("demo seed", () => {
  afterAll(async () => {
    await closeFixtureDb();
    await closeDb();
  });

  it("runs again without adding anything", async () => {
    // The first run seeds what an earlier test may have left out; from then on nothing changes.
    await runModuleSeeds();
    const before = await counts();
    await runModuleSeeds();
    await runModuleSeeds();
    expect(await counts()).toEqual(before);
  }, 120_000);

  it("keeps invoice numbers gap-free: each counter is the series' highest issued number", async () => {
    const rows = await asSystem(
      (tx) => tx<
        { series: string; year: number; last_number: number; highest: number; issued: number }[]
      >`
        select c.series, c.year, c.last_number, coalesce(max(i.number_seq), 0)::int as highest,
          count(i.id)::int as issued
        from app.invoicing_series_counters c
        left join app.invoicing_invoices i
          on i.number is not null and i.series = c.series and i.number_year = c.year
        group by c.series, c.year, c.last_number
      `,
    );
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(row.last_number, `${row.series}${row.year}`).toBe(row.highest);
      expect(row.issued, `${row.series}${row.year}`).toBe(row.highest);
    }
    // Within a series, a later number never has an earlier date.
    const out = await asSystem(
      (tx) => tx<{ n: number }[]>`
        select count(*)::int as n
        from app.invoicing_invoices a join app.invoicing_invoices b
          on a.series = b.series and a.number_year = b.number_year
          and a.number_seq < b.number_seq and a.issue_date > b.issue_date
      `,
    );
    expect(out[0]?.n).toBe(0);
  });

  it("has the demo the README describes", async () => {
    const [demo] = await asSystem(
      (tx) => tx<
        {
          contacts: number;
          companies: number;
          people: number;
          products: number;
          services: number;
          categories: number;
          deals: number;
          stages: number;
          statuses: string[];
          invoice_states: string[];
          rectifying: number;
          actors: string[];
          undos: number;
          mentions: number;
          channel: number;
        }[]
      >`
        select
          (select count(*)::int from app.crm_contacts where id::text like '6a1f1000-%') as contacts,
          (select count(*)::int from app.crm_contacts
            where id::text like '6a1f1000-%' and kind = 'company') as companies,
          (select count(*)::int from app.crm_contacts
            where id::text like '6a1f1000-%' and kind = 'person') as people,
          (select count(*)::int from app.inventory_products where id::text like '7b3f0000-%')
            as products,
          (select count(*)::int from app.inventory_products
            where id::text like '7b3f0000-%' and kind = 'service') as services,
          (select count(*)::int from app.inventory_categories where id::text like '7b2f0000-%')
            as categories,
          (select count(*)::int from app.crm_deals where id::text like '6a1f1000-%') as deals,
          (select count(distinct stage_id)::int from app.crm_deals where id::text like '6a1f1000-%')
            as stages,
          (select array_agg(distinct status order by status) from app.sales_orders
            where id::text like '5a1f0000-%') as statuses,
          (select array_agg(distinct app.invoicing_state(id) order by app.invoicing_state(id))
            from app.invoicing_invoices where id::text like '6c1f0000-%') as invoice_states,
          (select count(*)::int from app.invoicing_invoices
            where id::text like '6c1f0000-%' and kind = 'rectifying') as rectifying,
          (select array_agg(distinct actor_type order by actor_type) from app.core_operations)
            as actors,
          (select count(*)::int from app.core_operations where kind = 'undo') as undos,
          (select count(*)::int from app.core_notes where cardinality(mentions) > 0) as mentions,
          (select count(*)::int from app.core_custom_fields
            where subject = 'crm.contact' and key = 'canal') as channel
      `,
    );
    expect(demo).toMatchObject({
      contacts: 20,
      products: 40,
      services: 5,
      categories: 5,
      stages: 5,
      rectifying: 1,
      channel: 1,
    });
    expect(demo?.companies).toBeGreaterThanOrEqual(10);
    expect(demo?.people).toBeGreaterThanOrEqual(8);
    expect(demo?.deals).toBeGreaterThanOrEqual(15);
    expect(demo?.statuses).toEqual([
      "cancelled",
      "confirmed",
      "delivered",
      "draft",
      "partially_delivered",
      "sent",
    ]);
    expect(demo?.invoice_states).toEqual(
      expect.arrayContaining(["cancelled", "draft", "issued", "overdue", "paid"]),
    );
    expect(demo?.actors).toEqual(expect.arrayContaining(["agent", "human", "integration"]));
    expect(demo?.undos).toBeGreaterThanOrEqual(1);
    expect(demo?.mentions).toBeGreaterThanOrEqual(3);
  });
});
