// User-testing round 2, task D1 (docs/qa/round-2/triage.md), the MCP part, against the local
// database: no tool description names a tool the actor does not have (L04); money is integer cents
// in answers and in filters alike, and says so (L03); an activity created by the AI is assigned
// to the key's owner when no one is named (L04).
import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { closeDb, type Actor } from "@/core/db";
import { createEngine, type Engine } from "@/core/engine";
import { createMemoryOutbox } from "@/core/hooks";
import { createKey } from "@/core/keys";
import { MONEY_NOTE } from "@/core/mcp/model-tools";
import { mcpTextContext } from "@/core/mcp/text";
import { coreToolNames, createToolset, reservedToolNames } from "@/core/mcp/toolset";
import type { McpTool } from "@/core/mcp/tool";
import { createMemoryModuleStateStore } from "@/core/modules";
import type { Role } from "@/core/permissions";
import { modules } from "@/modules";
import {
  asSystem,
  closeFixtureDb,
  createTestUser,
  deleteTestUsers,
  insertKey,
  skipDb,
  type TestUser,
} from "@/tests/helpers/db";
import { restClient } from "@/tests/helpers/rest";

const moduleToolNames = [
  "inventory_stock_adjust",
  "invoicing_invoice_from_order",
  "invoicing_payment_register",
  "sales_quotation_create",
  "sales_order_confirm",
  "sales_order_cancel",
];
const roles: Role[] = ["admin", "manager", "sales", "warehouse", "readonly"];

/** Every text of a tool the AI reads: its description and its input schema's descriptions. */
function texts(tool: McpTool): string {
  return `${tool.description} ${JSON.stringify(tool.inputSchema)}`;
}

describe.skipIf(skipDb)("MCP, round 2", () => {
  let engine: Engine;
  const users = {} as Record<Role, TestUser>;
  const tag = `r2mcp-${randomUUID().slice(0, 8)}`;
  let customer: string;
  let invoices: string[] = [];

  async function toolsOf(role: Role): Promise<{ actor: Actor; tools: McpTool[] }> {
    const subjects = engine.models.all().map((definition) => definition.subject);
    const keyId = await insertKey(users[role], "mcp", {
      models: Object.fromEntries(subjects.map((subject) => [subject, "delete"])),
      capabilities: { custom_fields: true, bulk: true, undo: true },
      tools: Object.fromEntries(moduleToolNames.map((name) => [name, true])),
    });
    const actor: Actor = { kind: "agent", userId: users[role].userId, keyId, keyName: "r2" };
    const toolset = createToolset({
      engine,
      actor,
      manifests: modules,
      context: mcpTextContext(modules),
    });
    return { actor, tools: await toolset.list() };
  }

  beforeAll(async () => {
    engine = await createEngine(modules, {
      moduleState: createMemoryModuleStateStore(),
      outbox: createMemoryOutbox(),
    });
    for (const role of roles) users[role] = await createTestUser(role);
    const [row] = await asSystem(
      (tx) => tx<{ id: string }[]>`
        insert into app.crm_contacts (kind, name) values ('company', ${`${tag} Colegio S.L.`})
        returning id::text
      `,
    );
    customer = row?.id as string;
    // Two draft invoices of known totals, 168,24 € and 50,00 € (drafts: no series number used).
    const made = await asSystem(
      (tx) => tx<{ id: string }[]>`
        insert into app.invoicing_invoices (customer_id)
        values (${customer}::uuid), (${customer}::uuid)
        returning id::text
      `,
    );
    invoices = made.map((invoice) => invoice.id);
    await asSystem(
      (tx) => tx`
        insert into app.invoicing_invoice_lines (invoice_id, description, quantity, unit_price,
          discount, tax_rate_id, tax_rate_bp, amount_net, amount_tax)
        values
          (${invoices[0] as string}::uuid, 'Pupitres', 1, 13904, 0, 'iva21', 2100, 13904, 2920),
          (${invoices[1] as string}::uuid, 'Sillas', 1, 5000, 0, 'iva0', 0, 5000, 0)
      `,
    );
  });

  afterAll(async () => {
    await asSystem(async (tx) => {
      await tx`delete from app.crm_activities where title like ${`${tag}%`}`;
      await tx`delete from app.crm_deals where title like ${`${tag}%`}`;
      await tx`delete from app.crm_contacts where name like ${`${tag} Otra%`}`;
      await tx`delete from app.invoicing_invoice_lines where invoice_id = any(${invoices}::uuid[])`;
      await tx`delete from app.invoicing_invoices where id = any(${invoices}::uuid[])`;
      await tx`delete from app.crm_contacts where id = ${customer}::uuid`;
    });
    await deleteTestUsers(Object.values(users));
    await closeFixtureDb();
    await closeDb();
  });

  it("names in its descriptions only tools the actor has, for every role", async () => {
    const possible = new Set([...coreToolNames, ...reservedToolNames(engine), ...moduleToolNames]);
    for (const role of roles) {
      const { tools } = await toolsOf(role);
      const names = new Set(tools.map((tool) => tool.name));
      const dead = tools.flatMap((tool) =>
        (texts(tool).match(/\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/g) ?? [])
          .filter((token) => possible.has(token) && !names.has(token))
          .map((token) => `${role}: ${tool.name} → ${token}`),
      );
      expect(dead).toEqual([]);
    }
    // The round 2 cases: an activity's person and an order line's update.
    const { tools } = await toolsOf("admin");
    expect(texts(tools.find((tool) => tool.name === "crm_activity_create") as McpTool)).not.toMatch(
      /core_user_list/,
    );
    expect(
      texts(tools.find((tool) => tool.name === "sales_order_line_get") as McpTool),
    ).not.toMatch(/sales_order_line_update/);
  });

  it("gives and takes money in integer cents, and says so", async () => {
    const { tools } = await toolsOf("manager");
    const list = tools.find((tool) => tool.name === "invoicing_invoice_list") as McpTool;
    expect(list.description).toContain("integer cents");
    expect(JSON.stringify(list.inputSchema)).toContain("integer cents");

    const filtered = (await list.run({
      filters: [
        { field: "customer", operator: "in", values: [customer] },
        { field: "amount_total", operator: "gt", values: ["15000"] },
      ],
    })) as {
      amounts_in: string;
      data: { records: { fields: Record<string, unknown> }[] };
    };
    expect(filtered.amounts_in).toBe("cents");
    // 168,24 € = 16824 cents: the 50,00 € invoice is below 150,00 €.
    expect(filtered.data.records.map((record) => record.fields.amount_total)).toEqual([16824]);

    // The answer's own number goes back into a filter unchanged.
    const exact = (await list.run({
      filters: [{ field: "amount_total", operator: "eq", values: ["16824"] }],
    })) as { data: { records: { id: string }[] } };
    expect(exact.data.records.map((record) => record.id)).toContain(invoices[0]);

    // Euros with a decimal point are refused, naming the field and the unit.
    await expect(
      list.run({ filters: [{ field: "amount_total", operator: "gt", values: ["150.00"] }] }),
    ).rejects.toMatchObject({ code: "invalid_query", message: /integer cents/ });

    const get = tools.find((tool) => tool.name === "invoicing_invoice_get") as McpTool;
    const one = (await get.run({ id: invoices[0] })) as { amounts_in: string };
    expect(one.amounts_in).toBe("cents");
    // Every money field of a write schema says cents.
    const line = tools.find((tool) => tool.name === "crm_deal_create") as McpTool;
    expect(JSON.stringify(line.inputSchema)).toContain(MONEY_NOTE);
  });

  it("takes cents in bulk preview filters too, in MCP and REST, as the lists", async () => {
    const { tools } = await toolsOf("manager");
    const bulk = tools.find((tool) => tool.name === "bulk_preview") as McpTool;
    const operation = { op: "set", field: "notes", value: "Revisar" };
    const filters = (value: string) => [
      { field: "customer", operator: "in", values: [customer] },
      { field: "amount_total", operator: "gte", values: [value] },
    ];
    // 15000 cents = 150,00 €: only the 168,24 € draft, as the list says.
    const preview = (await bulk.run({
      model: "invoicing.invoice",
      filters: filters("15000"),
      operation,
    })) as { count: number };
    expect(preview.count).toBe(1);
    await expect(
      bulk.run({ model: "invoicing.invoice", filters: filters("150.00"), operation }),
    ).rejects.toMatchObject({ code: "invalid_query", message: /integer cents/ });

    // REST: the same unit for the list and the bulk preview; euros are a 422, never a 500.
    const rest = restClient(engine);
    const key = (
      await createKey(users.manager.actor, "rest", "r2", {
        // The totals sum the lines: the key reads them too.
        models: { "invoicing.invoice": "write", "invoicing.invoice_line": "read" },
        capabilities: { bulk: true },
      })
    ).plaintext;
    const listed = await rest(
      "GET",
      `/invoicing/invoices?filter[customer][in]=${customer}&filter[amount_total][gte]=15000`,
      { key },
    );
    expect(listed.status).toBe(200);
    expect((listed.body.data as { amount_total: number }[]).map((row) => row.amount_total)).toEqual(
      [16824],
    );
    const euros = await rest("GET", "/invoicing/invoices?filter[amount_total][gte]=10.00", { key });
    expect(euros.status).toBe(422);
    expect(euros.body.error?.code).toBe("validation_failed");
    const restBulk = await rest("POST", "/bulk/preview", {
      key,
      body: { model: "invoicing.invoice", filters: filters("15000"), operation },
    });
    expect(restBulk.status).toBe(200);
    expect((restBulk.body.data as { count: number }).count).toBe(1);
    const restEuros = await rest("POST", "/bulk/preview", {
      key,
      body: { model: "invoicing.invoice", filters: filters("150.00"), operation },
    });
    expect(restEuros.status).toBe(422);
  });

  it("assigns an activity to the key's owner when no one is named", async () => {
    const { tools } = await toolsOf("sales");
    const create = tools.find((tool) => tool.name === "crm_activity_create") as McpTool;
    const values = (create.inputSchema.properties as Record<string, Record<string, unknown>>)
      .values as { required?: string[]; properties: Record<string, { description?: string }> };
    expect(values.required ?? []).not.toContain("assigned_to");
    expect(values.properties.assigned_to?.description).toMatch(/owns this access key/);

    const preview = (await create.run({
      values: {
        kind: "call",
        title: `${tag} Llamar a Colegio`,
        due_at: "2099-01-02T09:30:00Z",
        contact: customer,
      },
    })) as { data: { records: { changes: { field: string; after: unknown }[] }[] } };
    const changes = preview.data.records[0]?.changes ?? [];
    expect(changes.find((change) => change.field === "assigned_to")?.after).toBe(
      users.sales.userId,
    );
  });

  it("refuses an activity on another customer's deal, through MCP and REST (round 2, C top1)", async () => {
    const [deal] = await asSystem(
      (tx) => tx<{ id: string }[]>`
        with other as (
          insert into app.crm_contacts (kind, name) values ('company', ${`${tag} Otra S.L.`})
          returning id
        )
        insert into app.crm_deals (title, contact_id, stage_id)
        select ${`${tag} Reforma`}, other.id, '6a1f0000-0000-4000-8000-000000000001'::uuid
        from other
        returning id::text
      `,
    );
    const values = {
      kind: "meeting",
      title: `${tag} Visita a obra`,
      due_at: "2099-01-03T09:30:00Z",
      contact: customer,
      deal: deal?.id,
    };
    const { tools } = await toolsOf("sales");
    const create = tools.find((tool) => tool.name === "crm_activity_create") as McpTool;
    // The preview checks the fields; the database guard refuses at apply, with its reason.
    const preview = (await create.run({ values })) as { confirmation_token: string; count: number };
    const apply = tools.find((tool) => tool.name === "apply") as McpTool;
    const applied = (await apply.run({
      confirmation_token: preview.confirmation_token,
      count: preview.count,
    })) as { status: string; applied: number; message?: string };
    expect(applied).toMatchObject({
      applied: 0,
      message: expect.stringMatching(/another customer/),
    });
    expect(applied.status).not.toBe("applied");

    const rest = restClient(engine);
    const key = (
      await createKey(users.sales.actor, "rest", "r2", {
        models: { "crm.activity": "write", "crm.contact": "read", "crm.deal": "read" },
      })
    ).plaintext;
    const refused = await rest("POST", "/crm/activities", {
      key,
      body: { ...values, assigned_to: users.sales.userId },
    });
    expect(refused.status).toBe(422);
    expect(refused.body.error?.details?.map((detail) => detail.field)).toContain("deal");
  });
});
