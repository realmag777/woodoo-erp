// Products below their minimum (SPEC: low-stock list and dashboard widget): active products (not
// services) with a minimum whose available stock is below it, the largest shortfall first. Read as
// the actor under RLS, with read on products checked first: a person who may not read products
// gets nothing.
import "server-only";

import { withActor, type Actor } from "@/core/db";
import { can } from "@/core/permissions/can";

import { PRODUCT_SUBJECT } from "./models";
import { toThousandths } from "./moves";

export interface LowStockItem {
  readonly id: string;
  readonly sku: string;
  readonly name: string;
  readonly unit: string;
  /** Thousandths. */
  readonly available: number;
  readonly minimum: number;
}

export interface LowStock {
  readonly count: number;
  /** The largest shortfall first, at most `limit`. */
  readonly items: readonly LowStockItem[];
}

const LIMIT_MAX = 200;

export async function lowStock(actor: Actor, limit = LIMIT_MAX): Promise<LowStock | null> {
  if (!(await can(actor, PRODUCT_SUBJECT, "read"))) return null;
  const size = Math.max(1, Math.min(Math.trunc(limit) || 1, LIMIT_MAX));
  return withActor(actor, async (tx) => {
    const rows = await tx<
      {
        id: string;
        sku: string;
        name: string;
        unit: string;
        available: string;
        minimum: string;
        total: number;
      }[]
    >`
      with levels as (
        select p.id, p.sku, p.name, p.unit, p.min_stock,
          coalesce(sum(l.available), 0) as available
        from app.inventory_products p
        left join app.inventory_stock_levels l on l.product_id = p.id
        where p.deleted_at is null and p.active and p.kind = 'product'
          and p.min_stock is not null
        group by p.id
      )
      select id::text, sku, name, unit, available::text, min_stock::text as minimum,
        (count(*) over ())::int as total
      from levels
      where available < min_stock
      order by min_stock - available desc, name, id
      limit ${size}
    `;
    return {
      count: rows[0]?.total ?? 0,
      items: rows.map((row) => ({
        id: row.id,
        sku: row.sku,
        name: row.name,
        unit: row.unit,
        available: toThousandths(row.available) ?? 0,
        minimum: toThousandths(row.minimum) ?? 0,
      })),
    };
  });
}
