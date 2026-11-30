// Field labels per viewer (core/views/bulk/service.ts, core/audit/view.ts `summaryText`,
// core/audit/csv.ts): a person who may not see a field (`visibleTo`: the product cost is for people
// who write products) never reads its label — not in the bulk history, not in the audit CSV. The
// other fields are named; an operation on hidden fields only says "fields you cannot see".
//
// It runs in the "exclusive" project (vitest.config.mts), after every other test file and alone:
// it gives the read-only role the `bulk` and `audit` capabilities for a moment (no default role
// reads products and holds them without writing products), which other tests of that role must not
// see. Each grant is noted in the shared-state journal before it is made (tests/helpers/
// shared-state.ts), so a run killed meanwhile is put right by the next run's global setup.

import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { auditCsvResponse } from "@/core/audit/csv";
import { closeDb } from "@/core/db";
import { createEngine, type Engine } from "@/core/engine";
import { createMemoryModuleStateStore } from "@/core/modules";
import {
  applyBulkForView,
  bulkHistoryForView,
  previewBulkForView,
} from "@/core/views/bulk/service";
import { createViewContext } from "@/core/views/format";
import { parseCsv } from "@/e2e/helpers/csv";
import es from "@/messages/es.json";
import { inventory } from "@/modules/inventory/manifest";
import invEs from "@/modules/inventory/i18n/es.json";
import {
  asSystem,
  closeFixtureDb,
  createTestUser,
  deleteTestUsers,
  skipDb,
  type TestUser,
} from "@/tests/helpers/db";
import { noteSharedChange, type RoleLevel } from "@/tests/helpers/shared-state";

const messages: Record<string, unknown> = { ...es, inventory: invEs };
const context = createViewContext("es", (key, params) => {
  const found = key
    .split(".")
    .reduce<unknown>(
      (node, part) => (node as Record<string, unknown> | undefined)?.[part],
      messages,
    );
  if (typeof found !== "string") return key;
  return found.replace(/\{(\w+)[^}]*\}/g, (_, name: string) => String(params?.[name] ?? name));
});
const SUBJECT = "inventory.product";
const granted: RoleLevel = { level: "write", source: "override" };

/** Gives the read-only role a capability, noted in the journal first; the function puts it back. */
async function grantReader(capability: string): Promise<() => Promise<void>> {
  const [row] = await asSystem(
    (tx) => tx<RoleLevel[]>`
      select level, source from app.core_role_permissions
      where role = 'readonly' and subject = ${capability}
    `,
  );
  const before = row ?? { level: "none", source: "default" };
  const forget = noteSharedChange({
    kind: "role",
    role: "readonly",
    subject: capability,
    before,
    set: granted,
  });
  const write = (value: RoleLevel) =>
    asSystem(
      (tx) => tx`
        update app.core_role_permissions set level = ${value.level}, source = ${value.source}
        where role = 'readonly' and subject = ${capability}
      `,
    );
  await write(granted);
  return async () => {
    await write(before);
    forget();
  };
}

describe.skipIf(skipDb)("field labels per viewer", () => {
  let engine: Engine;
  let warehouse: TestUser;
  let reader: TestUser;
  let manager: TestUser;
  const tag = `bhv${randomUUID().slice(0, 6)}`;
  let ids: string[] = [];
  const restores: (() => Promise<void>)[] = [];

  beforeAll(async () => {
    engine = await createEngine([inventory], { moduleState: createMemoryModuleStateStore() });
    [warehouse, reader, manager] = await Promise.all([
      createTestUser("warehouse"),
      createTestUser("readonly"),
      createTestUser("manager"),
    ]);
    ids = await asSystem(async (tx) =>
      (
        await tx<{ id: string }[]>`
          insert into app.inventory_products (sku, name, kind, unit, sale_price, cost, tax_rate_id)
          select ${tag} || '-' || n, ${tag} || ' ' || n, 'product', 'ud', 1000, 400, 'iva21'
          from generate_series(1, 2) as n
          returning id::text
        `
      ).map((row) => row.id),
    );
    restores.push(await grantReader("bulk"), await grantReader("audit"));
  });

  afterAll(async () => {
    for (const restore of restores) await restore();
    await asSystem((tx) => tx`delete from app.inventory_products where name like ${`${tag}%`}`);
    await deleteTestUsers([warehouse, reader, manager].filter(Boolean));
    await closeFixtureDb();
    await closeDb();
  });

  /** Applies `operation` as the warehouse person; the operation's id. */
  async function applied(operation: Record<string, unknown>): Promise<string> {
    const preview = await previewBulkForView(
      engine,
      warehouse.actor,
      {
        subject: SUBJECT,
        mode: "operation",
        selection: { kind: "ids", ids },
        versions: {},
        operation,
      },
      context,
    );
    const result = await applyBulkForView(
      engine,
      warehouse.actor,
      { subject: SUBJECT, token: preview.token, count: preview.count },
      context,
    );
    expect(result.status).toBe("applied");
    return result.operationId as string;
  }

  const summaryFor = async (user: TestUser, operationId: string) =>
    (await bulkHistoryForView(engine, user.actor, SUBJECT, 1, context)).rows.find(
      (row) => row.id === operationId,
    )?.summary;

  const sale = invEs.product.fields.sale_price;
  const costLabel = invEs.product.fields.cost;

  it("omits the cost in the history for a viewer who may not see it", async () => {
    const price = await applied({ op: "adjust", field: "sale_price", by: "amount", amount: 100 });
    const cost = await applied({ op: "adjust", field: "cost", by: "amount", amount: 50 });

    // The person who made them sees both labels, with what each operation did (amounts in euros;
    // this test translator does not format numbers).
    expect(await summaryFor(warehouse, price)).toBe(`${sale} +1`);
    expect(await summaryFor(warehouse, cost)).toBe(`${costLabel} +0.5`);

    // A reader with `bulk` who does not write products sees no cost: not its label either.
    expect(await summaryFor(reader, price)).toBe(`${sale} +1`);
    const hidden = await summaryFor(reader, cost);
    expect(hidden).toBe(`${es.operations.summary.hiddenFields} +0.5`);
    expect(hidden).not.toContain(costLabel);
  });

  it("leaves the hidden field out of the audit CSV, its name and its label", async () => {
    // Pending edits of both fields in one operation: the CSV of its entries.
    const page = await previewBulkForView(
      engine,
      warehouse.actor,
      {
        subject: SUBJECT,
        mode: "edits",
        edits: ids.map((id) => ({ id, version: "0", values: { sale_price: 1990, cost: 990 } })),
      },
      context,
    );
    const result = await applyBulkForView(
      engine,
      warehouse.actor,
      { subject: SUBJECT, token: page.token, count: page.count },
      context,
    );
    expect(result.status).toBe("applied");
    // Only this operation's entries: the export stays as small on a long-lived database with
    // thousands of audit rows as on a fresh one.
    const params = new URLSearchParams(
      `f[subject][in]=${SUBJECT}&f[operation][eq]=${String(result.operationId)}`,
    );

    const csvOf = async (user: TestUser) => {
      const response = await auditCsvResponse(engine, user.actor, params, context);
      expect(response.status).toBe(200);
      const [header, ...rows] = parseCsv(await response.text());
      const column = (name: string) => header?.indexOf(name) ?? -1;
      // This run's entries: its products' titles.
      const mine = rows.filter((row) => row[column(es.audit.csv.record)]?.startsWith(tag));
      return mine.map((row) => ({
        summary: row[column(es.audit.csv.operation)] ?? "",
        fields: row[column(es.audit.csv.fields)] ?? "",
      }));
    };

    // A manager (audit, and write on products) sees both fields of the two-field operation, by
    // their labels.
    const pair = (rows: { summary: string; fields: string }[]) =>
      rows.find((row) => row.fields.split(", ").includes(sale) && row.summary !== "");
    const full = pair(await csvOf(manager));
    expect(full?.fields.split(", ").sort()).toEqual([costLabel, sale].sort());
    expect(full?.summary).toBe(`Cambio masivo: ${sale}, ${costLabel}`);

    // The reader sees the price alone: no cost column, no cost label.
    const rows = await csvOf(reader);
    expect(rows.length).toBeGreaterThan(0);
    expect(pair(rows)?.fields.split(", ")).toEqual([sale]);
    expect(pair(rows)?.summary).toBe(`Cambio masivo: ${sale}`);
    for (const row of rows) {
      expect(row.summary).not.toContain(costLabel);
      expect(row.fields).not.toContain(costLabel);
    }
  });
});
