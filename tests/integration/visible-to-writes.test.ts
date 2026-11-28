// A field hidden from an actor (`visibleTo`) is not writable by that actor either (carried over
// from 2.4): through the record service and through the MCP tools. The fixture model's price is
// shown only to actors with the `custom_fields` capability (the admin by default): the sales role
// writes the model but neither reads nor writes its price.
import { randomUUID } from "node:crypto";

import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { closeDb } from "@/core/db";
import { createEngine, type Engine } from "@/core/engine";
import { createKey } from "@/core/keys";
import { toolBase } from "@/core/mcp/model-tools";
import { createMemoryModuleStateStore } from "@/core/modules";
import type { ModelDefinition } from "@/core/models/types";
import { RecordError } from "@/core/records/errors";
import { createAllTypesModel, type AllTypesModel } from "@/tests/fixtures/models/all-types";
import {
  closeFixtureDb,
  createTestUser,
  deleteTestUsers,
  skipDb,
  type TestUser,
} from "@/tests/helpers/db";
import { callTool, connectMcp } from "@/tests/helpers/mcp";

describe.skipIf(skipDb)("fields hidden by visibleTo are not writable", () => {
  let model: AllTypesModel;
  let definition: ModelDefinition;
  let engine: Engine;
  let admin: TestUser;
  let sales: TestUser;
  const clients: Client[] = [];

  beforeAll(async () => {
    model = await createAllTypesModel(`t_vis_${randomUUID().replace(/-/g, "").slice(0, 8)}`);
    const price = model.definition.fields.price as NonNullable<ModelDefinition["fields"][string]>;
    definition = {
      ...model.definition,
      fields: {
        ...model.definition.fields,
        price: { ...price, visibleTo: { subject: "custom_fields", level: "write" } },
      },
    };
    engine = await createEngine([], {
      extraModels: [definition],
      moduleState: createMemoryModuleStateStore(),
    });
    admin = await createTestUser("admin");
    sales = await createTestUser("sales");
  });

  afterAll(async () => {
    await Promise.all(clients.map((client) => client.close().catch(() => undefined)));
    await model?.drop();
    await deleteTestUsers([admin, sales]);
    await closeFixtureDb();
    await closeDb();
  });

  async function refusal(run: () => Promise<unknown>): Promise<RecordError> {
    const error = await run().then(
      () => null,
      (reason: unknown) => reason,
    );
    expect(error).toBeInstanceOf(RecordError);
    return error as RecordError;
  }

  it("the record service refuses the hidden field on create and on update", async () => {
    const created = await refusal(() =>
      engine.records.save(sales.actor, model.subject, { values: { name: "Oculto", price: 500 } }),
    );
    expect(created.code).toBe("invalid");
    expect(created.issues).toEqual([{ field: "price", messageKey: "validation.notWritable" }]);

    const saved = await engine.records.save(sales.actor, model.subject, {
      values: { name: "Sin precio" },
    });
    const updated = await refusal(() =>
      engine.records.save(sales.actor, model.subject, {
        id: saved.record.id,
        values: { price: 100 },
      }),
    );
    expect(updated.issues[0]).toMatchObject({
      field: "price",
      messageKey: "validation.notWritable",
    });

    // Whoever sees the field writes it.
    const own = await engine.records.save(admin.actor, model.subject, {
      id: saved.record.id,
      values: { price: 100 },
    });
    expect(own.changed).toBe(true);
  });

  it("MCP: the hidden field is neither in the tools, nor readable, nor writable", async () => {
    const base = toolBase(model.subject);
    const [record] = await model.seed([{ name: "Con precio", price: 1234 }]);
    const salesKey = await createKey(sales.actor, "mcp", "ventas", {
      models: { [model.subject]: "write" },
    });
    // The key needs the capability too: a key never sees more than its own map allows.
    const adminKey = await createKey(admin.actor, "mcp", "admin", {
      models: { [model.subject]: "write" },
      capabilities: { custom_fields: true },
    });
    const salesClient = await connectMcp(engine, salesKey.plaintext, { manifests: [] });
    const adminClient = await connectMcp(engine, adminKey.plaintext, { manifests: [] });
    clients.push(salesClient, adminClient);

    const valuesOf = async (client: Client, tool: string) => {
      const found = (await client.listTools()).tools.find((candidate) => candidate.name === tool);
      return (found?.inputSchema.properties as Record<string, { properties: object }>).values
        ?.properties;
    };
    expect(await valuesOf(salesClient, `${base}_create`)).not.toHaveProperty("price");
    expect(await valuesOf(adminClient, `${base}_create`)).toHaveProperty("price");

    const read = await callTool(salesClient, `${base}_get`, { id: record });
    expect((read.body.data as { record: { fields: object } }).record.fields).not.toHaveProperty(
      "price",
    );
    const adminRead = await callTool(adminClient, `${base}_get`, { id: record });
    expect((adminRead.body.data as { record: { fields: object } }).record.fields).toHaveProperty(
      "price",
      1234,
    );

    const write = await callTool(salesClient, `${base}_update`, {
      id: record,
      values: { price: 1 },
    });
    // A field the actor cannot see is no field for it: refused like REST's 422, naming it.
    expect(write.isError).toBe(true);
    expect(write.body.error).toMatchObject({
      code: "validation_failed",
      issues: [expect.objectContaining({ field: "price" })],
    });
    expect(write.body).not.toHaveProperty("confirmation_token");

    const bulk = await callTool(salesClient, "bulk_preview", {
      model: model.subject,
      ids: [record],
      operation: { op: "set", field: "price", value: 1 },
    });
    // Sales has no bulk capability: the tool is not there at all.
    expect(bulk.body.error?.code).toBe("unknown_tool");
  });
});
