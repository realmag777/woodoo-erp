// The two MCP showcases of the SPEC, run the way an agent would — through the official SDK client
// against the gateway's handler, with the seeded demo data (stage 7b, DIRECTRICES 6.3, 6.4, 3.4):
// (a) "Show customers with unpaid invoices, then create an order for Talleres Ruiz for 5 units of
//     the Martillo de carpintero 500 g": list → quotation preview → apply → confirm preview with
//     the stock impact → apply (audit actor agent + key name) → undo preview → apply: the order is
//     cancelled and its reservation released;
// (b) "Add a field 'Talla' (S, M, L, XL) to products and set it to M for all T-shirts": custom
//     field preview → apply → bulk preview over the category Camisetas → apply.
// Plus the module tools' rights, the invoice and payment tools, the stock adjustment, and a
// database refusal at apply explained with its own message. The keys hold no `bulk` (like the
// "Lectura y escritura" preset and the sales role): a document with its lines is not a bulk
// change. Everything this file writes for the demo customer — orders, lines, invoices, stock
// moves — is removed afterwards (by its creator, the file's own user): the demo stays as it was.
import { randomUUID } from "node:crypto";

import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { closeDb } from "@/core/db";
import { createEngine, type Engine } from "@/core/engine";
import { createKey, type KeyPermissionsInput } from "@/core/keys";
import { createMemoryModuleStateStore } from "@/core/modules";
import { modules } from "@/modules";
import { seedIds as invSeed } from "@/modules/inventory/seed.mts";
import {
  asSystem,
  closeFixtureDb,
  createTestUser,
  deleteTestUsers,
  fixtureDb,
  skipDb,
  type TestUser,
} from "@/tests/helpers/db";
import { callTool, connectMcp, type ToolAnswer } from "@/tests/helpers/mcp";

const RUIZ = "Talleres Ruiz S.L.";
const HAMMER_SKU = "HER-001";

const everything = (): KeyPermissionsInput => ({
  models: Object.fromEntries(
    [
      "crm.contact",
      "inventory.product",
      "inventory.category",
      "inventory.stock_move",
      "sales.order",
      "sales.order_line",
      "invoicing.invoice",
      "invoicing.invoice_line",
      "invoicing.payment",
    ].map((subject) => [subject, "delete"]),
  ),
  capabilities: { custom_fields: true, undo: true },
  tools: {
    sales_quotation_create: true,
    sales_order_confirm: true,
    sales_order_cancel: true,
    invoicing_invoice_from_order: true,
    invoicing_payment_register: true,
    inventory_stock_adjust: true,
  },
});

describe.skipIf(skipDb)("MCP showcases", () => {
  let engine: Engine;
  let owner: TestUser;
  const clients: Client[] = [];
  const fieldKeys: string[] = [];

  beforeAll(async () => {
    engine = await createEngine(modules, { moduleState: createMemoryModuleStateStore() });
    owner = await createTestUser("admin");
  });

  afterAll(async () => {
    await Promise.all(clients.map((client) => client.close().catch(() => undefined)));
    await asSystem(async (tx) => {
      // What this file's user created (the agent's writes are stamped with the key's owner).
      const mine = owner?.userId ?? "00000000-0000-0000-0000-000000000000";
      await tx`delete from app.invoicing_payments where created_by = ${mine}::uuid`;
      await tx`delete from app.invoicing_invoice_lines where invoice_id in
        (select id from app.invoicing_invoices where created_by = ${mine}::uuid)`;
      await tx`delete from app.invoicing_invoices where created_by = ${mine}::uuid`;
      await tx`delete from app.inventory_stock_moves
        where created_by = ${mine}::uuid and reverses_move_id is not null`;
      await tx`delete from app.inventory_stock_moves where created_by = ${mine}::uuid`;
      await tx`delete from app.sales_order_lines where order_id in
        (select id from app.sales_orders where created_by = ${mine}::uuid)`;
      await tx`delete from app.sales_orders where created_by = ${mine}::uuid`;
      await tx`delete from app.inventory_stock_moves where product_id in
        (select id from app.inventory_products where name like ${`${tag}%`})`;
      await tx`delete from app.inventory_products where name like ${`${tag}%`}`;
      await tx`delete from app.crm_contacts where name like ${`${tag}%`}`;
      for (const key of fieldKeys) {
        await tx`update app.inventory_products set custom = custom - ${key} where custom ? ${key}`;
        await tx`delete from app.core_custom_fields where key = ${key}`;
      }
    });
    await deleteTestUsers([owner]);
    await closeFixtureDb();
    await closeDb();
  });

  const tag = `mcps-${randomUUID().slice(0, 8)}`;

  /** A customer and two products of this file only (system writes, removed afterwards). */
  async function ownCustomerAndProducts(): Promise<{ customer: string; skus: [string, string] }> {
    const skus: [string, string] = [`${tag.toUpperCase()}-F1`, `${tag.toUpperCase()}-J2`];
    return asSystem(async (tx) => {
      const [contact] = await tx<{ id: string }[]>`
        insert into app.crm_contacts (kind, name, tax_id)
        values ('company', ${`${tag} Talleres de prueba S.L.`}, 'B12345674')
        returning id::text
      `;
      await tx`
        insert into app.inventory_products (sku, name, kind, unit, sale_price, tax_rate_id)
        values (${skus[0]}, ${`${tag} Tornillos`}, 'product', 'ud', 1295, 'iva21'),
          (${skus[1]}, ${`${tag} Semillas`}, 'product', 'ud', 395, 'iva10')
      `;
      return { customer: (contact as { id: string }).id, skus };
    });
  }

  async function connect(permissions: KeyPermissionsInput, name = "Claude escaparate") {
    const created = await createKey(owner.actor, "mcp", name, permissions);
    const client = await connectMcp(engine, created.plaintext);
    clients.push(client);
    return client;
  }

  const data = <T>(answer: ToolAnswer) => answer.body.data as T;

  async function commit(client: Client, preview: ToolAnswer): Promise<ToolAnswer> {
    expect(preview.isError, preview.text).toBe(false);
    expect(preview.body.status, preview.text).toBe("preview");
    return callTool(client, "apply", {
      confirmation_token: preview.body.confirmation_token,
      count: preview.body.count,
    });
  }

  it("(a) customers with unpaid invoices, an order for 5 hammers, its undo", async () => {
    const client = await connect(everything(), "Claude escaparate A");

    // "Show customers with unpaid invoices": issued or overdue invoices, with their customers.
    const unpaid = await callTool(client, "invoicing_invoice_list", {
      filters: [{ field: "state", operator: "in", values: ["issued", "overdue"] }],
      page_size: 50,
    });
    const customers = Object.values(
      data<{ related_titles: Record<string, string> }>(unpaid).related_titles,
    );
    expect(customers).toContain(RUIZ);

    const found = await callTool(client, "crm_contact_list", { q: "Talleres Ruiz" });
    const customer = data<{ records: { id: string; title: string }[] }>(found).records.find(
      (record) => record.title === RUIZ,
    );
    expect(customer).toBeDefined();

    // "Create an order for Talleres Ruiz for 5 units": a quotation with its line and totals.
    const quotation = await callTool(client, "sales_quotation_create", {
      customer: customer?.id,
      lines: [{ product: HAMMER_SKU, quantity: 5 }],
    });
    const summary = data<{
      summary: {
        lines: { product: string; net: number }[];
        totals: { by_rate: unknown[]; total: number };
      };
    }>(quotation).summary;
    expect(summary.lines).toEqual([
      expect.objectContaining({ product: HAMMER_SKU, net: 5 * 1495 }),
    ]);
    expect(summary.totals.by_rate).toHaveLength(1);
    expect(quotation.body).toMatchObject({ count: 2 });
    const orderId = String(quotation.body.order_id);
    const created = await commit(client, quotation);
    expect(created.body).toMatchObject({ status: "applied", applied: 2 });

    // Confirm: the preview shows the stock impact before anything is reserved.
    const confirm = await callTool(client, "sales_order_confirm", { order_id: orderId });
    const effects = data<{ side_effects: string[] }>(confirm).side_effects;
    expect(effects.some((line) => line.startsWith("Martillo de carpintero 500 g: available"))).toBe(
      true,
    );
    const confirmed = await commit(client, confirm);
    expect(confirmed.body).toMatchObject({ status: "applied" });
    const confirmOperation = String(confirmed.body.operation_id);

    const reserved = async () => {
      const [row] = await fixtureDb()<{ held: string | null }[]>`
        select sum(quantity)::text as held from app.inventory_stock_moves
        where source_id = ${orderId}::uuid and kind in ('reservation', 'release')
      `;
      return Number(row?.held ?? 0);
    };
    expect(await reserved()).toBe(5);
    const audit = await fixtureDb()<{ actor_type: string; key_name: string }[]>`
      select distinct actor_type, key_name from app.core_audit_log
      where operation_id = ${confirmOperation}
    `;
    expect(audit).toEqual([{ actor_type: "agent", key_name: "Claude escaparate A" }]);

    // Undo the confirmation: the order is cancelled and its reservation released.
    const undo = await callTool(client, "undo", { operation_id: confirmOperation });
    expect((await commit(client, undo)).body).toMatchObject({ status: "applied" });
    const order = await engine.data.get(owner.actor, "sales.order", orderId);
    expect(order?.record.values.status).toBe("cancelled");
    expect(await reserved()).toBe(0);
  });

  it("(b) a field 'Talla' on products, set to M for every T-shirt", async () => {
    // The bulk change needs `bulk`.
    const permissions = everything();
    const client = await connect(
      { ...permissions, capabilities: { ...permissions.capabilities, bulk: true } },
      "Claude escaparate B",
    );
    const key = `talla_${Math.random().toString(36).slice(2, 8)}`;
    fieldKeys.push(key);
    const field = await callTool(client, "custom_fields_create", {
      model: "inventory.product",
      key,
      type: "choice",
      labels: { es: "Talla", en: "Size" },
      options: ["s", "m", "l", "xl"].map((value) => ({
        value,
        labels: { es: value.toUpperCase(), en: value.toUpperCase() },
      })),
    });
    expect((await commit(client, field)).body).toMatchObject({ status: "applied" });

    const categories = await callTool(client, "inventory_category_list", { q: "Camisetas" });
    const category = data<{ records: { id: string; title: string }[] }>(categories).records.find(
      (record) => record.title === "Camisetas",
    );
    expect(category?.id).toBe(invSeed.shirts);

    const bulk = await callTool(client, "bulk_preview", {
      model: "inventory.product",
      filters: [{ field: "category", operator: "in", values: [category?.id] }],
      operation: { op: "set", field: key, value: "m" },
    });
    expect(bulk.body).toMatchObject({ count: 3 });
    expect((await commit(client, bulk)).body).toMatchObject({ status: "applied", applied: 3 });

    const shirts = await callTool(client, "inventory_product_list", {
      filters: [{ field: "category", operator: "in", values: [category?.id] }],
    });
    const values = data<{ records: { fields: Record<string, unknown> }[] }>(shirts).records.map(
      (record) => record.fields[key],
    );
    expect(values).toEqual(["m", "m", "m"]);
  });

  it("offers a module tool only when the key names it and the role allows it", async () => {
    const named = await connect({
      models: { "sales.order": "write" },
      tools: { sales_order_confirm: true },
    });
    const unnamed = await connect({ models: { "sales.order": "write" } });
    const names = async (client: Client) =>
      (await client.listTools()).tools.map((tool) => tool.name);
    expect(await names(named)).toContain("sales_order_confirm");
    expect(await names(named)).not.toContain("sales_quotation_create");
    expect(await names(unnamed)).not.toContain("sales_order_confirm");

    const reader = await createTestUser("readonly");
    try {
      const theirs = await createKey(reader.actor, "mcp", "lector", {
        models: { "sales.order": "read" },
        tools: { sales_order_confirm: true },
      });
      const client = await connectMcp(engine, theirs.plaintext);
      clients.push(client);
      // The tool's own permission (write on orders) is not the read-only role's.
      expect(await names(client)).not.toContain("sales_order_confirm");
    } finally {
      await deleteTestUsers([reader]);
    }
  });

  it("invoices a confirmed order; a draft takes no payment", async () => {
    const client = await connect(everything());
    // Its own customer and products: other files use (and search) the demo's at the same time.
    const own = await ownCustomerAndProducts();
    const quotation = await callTool(client, "sales_quotation_create", {
      customer: own.customer,
      lines: [
        { product: own.skus[0], quantity: 2 },
        { product: own.skus[1], quantity: 1, discount: 10 },
      ],
    });
    await commit(client, quotation);
    const orderId = String(quotation.body.order_id);
    await commit(client, await callTool(client, "sales_order_confirm", { order_id: orderId }));

    const invoice = await callTool(client, "invoicing_invoice_from_order", { order_id: orderId });
    const totals = data<{ summary: { totals: { by_rate: unknown[] } } }>(invoice).summary.totals;
    expect(totals.by_rate.length).toBeGreaterThan(0);
    expect(String(invoice.body.next_step)).toContain("apply");
    const made = await commit(client, invoice);
    expect(made.body).toMatchObject({ status: "applied", applied: 3 });
    // Invoiced: the order can no longer be cancelled.
    const cancel = await callTool(client, "sales_order_cancel", { order_id: orderId });
    expect(cancel.body.error?.code).toBe("invalid");

    // A payment of a draft invoice is refused; issuing stays with a person.
    const payment = await callTool(client, "invoicing_payment_register", {
      invoice_id: invoice.body.invoice_id,
      amount: 100,
      method: "transfer",
    });
    expect(payment.body.error?.code).toBe("invalid");
    // The reference has the table's limit (100), stated in the tool's schema (carried over).
    const long = await callTool(client, "invoicing_payment_register", {
      invoice_id: invoice.body.invoice_id,
      amount: 100,
      method: "transfer",
      reference: "R".repeat(101),
    });
    expect(long.body.error).toMatchObject({ code: "invalid_input" });
    expect(long.body.error?.issues?.[0]?.field).toBe("reference");
  });

  it("refuses confirming an order at preview when the key may not read the stock", async () => {
    const client = await connect({
      models: { "sales.order": "write", "sales.order_line": "write", "crm.contact": "read" },
      tools: { sales_order_confirm: true },
    });
    const refused = await callTool(client, "sales_order_confirm", {
      order_id: "5a1f0000-0000-4000-8000-000000000003",
    });
    expect(refused.body.error?.code).toBe("forbidden");
    expect(refused.body.error?.message).toContain("Stock moves (inventory.stock_move)");
  });

  it("adjusts stock with a reason, and undoes it with the opposite move", async () => {
    const client = await connect(everything());
    const adjust = await callTool(client, "inventory_stock_adjust", {
      product: "HER-003",
      change: 2,
      reason: "Recuento de inventario",
    });
    const stock = data<{ summary: { on_hand_now: number; on_hand_after: number } }>(adjust).summary;
    expect(stock.on_hand_after - stock.on_hand_now).toBe(2);
    const adjusted = await commit(client, adjust);
    expect(adjusted.body).toMatchObject({ status: "applied", applied: 1 });
    const back = await callTool(client, "undo", { operation_id: adjusted.body.operation_id });
    expect((await commit(client, back)).body).toMatchObject({ status: "applied" });
  });

  it("undoes a quotation: the order is cancelled and its lines removed", async () => {
    const client = await connect(everything());
    const customer = (await engine.data.list(owner.actor, "crm.contact", { q: "Talleres Ruiz" }))
      .rows[0]?.id;
    const quotation = await callTool(client, "sales_quotation_create", {
      customer,
      lines: [{ product: "HER-002", quantity: 1 }],
    });
    const created = await commit(client, quotation);
    const undo = await callTool(client, "undo", { operation_id: created.body.operation_id });
    expect((await commit(client, undo)).body).toMatchObject({ status: "applied" });
    const order = await engine.data.get(
      owner.actor,
      "sales.order",
      String(quotation.body.order_id),
    );
    expect(order?.record.values.status).toBe("cancelled");
  });

  it("explains a database refusal at apply with its own message", async () => {
    const client = await connect({ models: { "sales.order": "write" } });
    // A quotation (a confirmed or cancelled order's header no longer changes at all, round 1).
    const order = (
      await engine.data.list(owner.actor, "sales.order", {
        filters: [{ field: "status", operator: "in", values: ["draft", "sent"] }],
      })
    ).rows[0];
    const preview = await callTool(client, "sales_order_update", {
      id: order?.id,
      values: { valid_until: "2000-01-01" },
    });
    const applied = await commit(client, preview);
    expect(applied.body).toMatchObject({
      status: "failed",
      message: "Valid until cannot be before the quotation date.",
    });
    expect((applied.body.failed as { reason: string }[])[0]?.reason).toBe(
      "Valid until cannot be before the quotation date.",
    );
  });
});
