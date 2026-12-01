// An order's timeline lists its lines' changes only to people who may read the lines (user testing
// round 1, task C, from the task B review): a role that reads orders but not their lines saw the
// lines' entries raw; they are left out for it (app.timeline_changes_internal checks app.can).
//
// It runs in the "exclusive" project (vitest.config.mts), alone: it lowers the read-only role's
// right on order lines for a moment (no default role reads orders without their lines), which
// other tests of that role must not see. The change is noted in the shared-state journal first
// (tests/helpers/shared-state.ts), so a run killed meanwhile is put right by the next run.
import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { closeDb } from "@/core/db";
import { createEngine, type Engine } from "@/core/engine";
import { createMemoryOutbox } from "@/core/hooks";
import { createMemoryModuleStateStore } from "@/core/modules";
import { timelinePageView } from "@/core/timeline/view";
import { createViewContext } from "@/core/views/format";
import coreEs from "@/messages/es.json";
import { modules } from "@/modules";
import salesEs from "@/modules/sales/i18n/es.json";
import { saveLine } from "@/modules/sales/lines";
import {
  asSystem,
  closeFixtureDb,
  createTestUser,
  deleteTestUsers,
  skipDb,
  type TestUser,
} from "@/tests/helpers/db";
import { noteSharedChange, type RoleLevel } from "@/tests/helpers/shared-state";

const messages: Record<string, unknown> = { ...coreEs, sales: salesEs };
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
const LINES = "sales.order_line";
const lowered: RoleLevel = { level: "none", source: "override" };

/** Takes order lines away from the read-only role, noted in the journal first; undone after. */
async function hideLinesFromReader(): Promise<() => Promise<void>> {
  const [row] = await asSystem(
    (tx) => tx<RoleLevel[]>`
      select level, source from app.core_role_permissions
      where role = 'readonly' and subject = ${LINES}
    `,
  );
  const before = row ?? { level: "read", source: "default" };
  const forget = noteSharedChange({
    kind: "role",
    role: "readonly",
    subject: LINES,
    before,
    set: lowered,
  });
  const write = (value: RoleLevel) =>
    asSystem(
      (tx) => tx`
        update app.core_role_permissions set level = ${value.level}, source = ${value.source}
        where role = 'readonly' and subject = ${LINES}
      `,
    );
  await write(lowered);
  return async () => {
    await write(before);
    forget();
  };
}

describe.skipIf(skipDb)("an order's timeline and its lines' rights", () => {
  let engine: Engine;
  let seller: TestUser;
  let reader: TestUser;
  const tag = `tcr-${randomUUID().slice(0, 8)}`;
  let customer = "";
  let restore: (() => Promise<void>) | null = null;

  beforeAll(async () => {
    engine = await createEngine(modules, {
      moduleState: createMemoryModuleStateStore(),
      outbox: createMemoryOutbox(),
    });
    [seller, reader] = await Promise.all([createTestUser("sales"), createTestUser("readonly")]);
    const [row] = await asSystem(
      (tx) => tx<{ id: string }[]>`
        insert into app.crm_contacts (kind, name, tax_id)
        values ('company', ${`${tag} cliente`}, 'B12345674')
        returning id::text
      `,
    );
    customer = (row as { id: string }).id;
  });

  afterAll(async () => {
    await restore?.();
    await asSystem(async (tx) => {
      await tx`delete from app.sales_order_lines where order_id in
        (select id from app.sales_orders where customer_id = ${customer}::uuid)`;
      await tx`delete from app.sales_orders where customer_id = ${customer}::uuid`;
      await tx`delete from app.crm_contacts where id = ${customer}::uuid`;
    });
    await deleteTestUsers([seller, reader].filter(Boolean));
    await closeFixtureDb();
    await closeDb();
  });

  it("leaves out the lines' entries for a role that may not read lines", async () => {
    const saved = await engine.records.save(seller.actor, "sales.order", {
      values: { customer },
    });
    const orderId = saved.record.id;
    await saveLine(engine, seller.actor, {
      orderId,
      productId: null,
      description: `${tag} portes`,
      quantity: 1_000,
      unitPrice: 1_500,
      discount: 0,
      taxRateId: "iva21",
    });
    const subjects = async (who: TestUser) =>
      (
        await timelinePageView(
          engine,
          who.actor,
          { subject: "sales.order", recordId: orderId },
          context,
        )
      ).entries.map((entry) => entry.summary);
    const line = salesEs.line.singular.charAt(0).toLowerCase() + salesEs.line.singular.slice(1);
    const added = `Añadió ${line}: ${tag} portes`;

    // Readers of lines see the line's entry on the order.
    expect(await subjects(seller)).toContain(added);
    expect(await subjects(reader)).toContain(added);

    restore = await hideLinesFromReader();
    const hidden = await subjects(reader);
    expect(hidden).not.toContain(added);
    // The order's own entries are still there.
    expect(hidden.length).toBeGreaterThan(0);
    expect(await subjects(seller)).toContain(added);
    await restore();
    restore = null;
  });
});
