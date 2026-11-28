// The access keys page's server side (DIRECTRICES 2.6): a person's own MCP keys, what a new key
// may be given (never above the role, never the administration subjects), creation with the
// plaintext answered once, revocation, and the presets.
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { closeDb } from "@/core/db";
import { createEngine, type Engine } from "@/core/engine";
import { accessKeysPageData, createKeyForView, revokeKeyForView } from "@/core/keys/view";
import { presetMap } from "@/core/keys/view-types";
import { createMemoryModuleStateStore } from "@/core/modules";
import { createViewContext } from "@/core/views/format";
import { modules } from "@/modules";
import {
  closeFixtureDb,
  createTestUser,
  deleteTestUsers,
  skipDb,
  type TestUser,
} from "@/tests/helpers/db";

const context = createViewContext("es", (key) => key);
const endpoint = "http://127.0.0.1:3300/api/mcp";

describe.skipIf(skipDb)("access keys page", () => {
  let engine: Engine;
  let warehouse: TestUser;
  let admin: TestUser;

  beforeAll(async () => {
    engine = await createEngine(modules, { moduleState: createMemoryModuleStateStore() });
    warehouse = await createTestUser("warehouse");
    admin = await createTestUser("admin");
  });

  afterAll(async () => {
    await deleteTestUsers([warehouse, admin]);
    await closeFixtureDb();
    await closeDb();
  });

  it("offers the role's models up to its level and its capabilities, never admin subjects", async () => {
    const data = await accessKeysPageData(
      engine,
      warehouse.actor,
      "mcp",
      endpoint,
      context,
      modules,
    );
    expect(data).toMatchObject({ type: "mcp", endpoint, keys: [] });
    const subjects = data?.models.map((model) => model.subject) ?? [];
    expect(subjects).toContain("inventory.product");
    expect(subjects).not.toContain("core.user");
    expect(subjects).not.toContain("core.settings");
    expect(data?.capabilities.map((capability) => capability.name).sort()).toEqual([
      "bulk",
      "undo",
    ]);
    const admins = await accessKeysPageData(engine, admin.actor, "mcp", endpoint, context, modules);
    expect(admins?.models.every((model) => model.max === "delete")).toBe(true);
    expect(admins?.capabilities.map((capability) => capability.name)).toContain("custom_fields");
    // Every module tool (6, stage 7b) for the admin; none of the write tools for a reader.
    expect(admins?.moduleTools).toBe(6);
  });

  it("creates a key within the role, shows the plaintext once, lists only its prefix", async () => {
    const data = await accessKeysPageData(
      engine,
      warehouse.actor,
      "mcp",
      endpoint,
      context,
      modules,
    );
    const preset = presetMap("write", data?.models ?? [], data?.capabilities ?? []);
    const created = await createKeyForView(
      engine,
      warehouse.actor,
      { name: "Almacén IA", ...preset },
      context,
      modules,
    );
    expect(created.status).toBe("created");
    const plaintext = created.status === "created" ? created.plaintext : "";
    expect(plaintext).toMatch(/^wd_mcp_/);

    const after = await accessKeysPageData(
      engine,
      warehouse.actor,
      "mcp",
      endpoint,
      context,
      modules,
    );
    const row = after?.keys.find((key) => key.name === "Almacén IA");
    expect(row).toMatchObject({ status: "active", lastUsed: null });
    expect(plaintext.startsWith(row?.prefix.replace("…", "") ?? "x")).toBe(true);
    expect(JSON.stringify(after)).not.toContain(plaintext);

    expect(await revokeKeyForView(warehouse.actor, row?.id, context)).toEqual({
      status: "revoked",
      message: "keys.revoked",
    });
    const revoked = await accessKeysPageData(
      engine,
      warehouse.actor,
      "mcp",
      endpoint,
      context,
      modules,
    );
    expect(revoked?.keys.find((key) => key.id === row?.id)?.status).toBe("revoked");
    expect((await revokeKeyForView(warehouse.actor, row?.id, context)).status).toBe("error");
    expect((await revokeKeyForView(admin.actor, 42, context)).status).toBe("error");
  });

  it("refuses an empty name, a level above the role and a capability the role lacks", async () => {
    expect(
      await createKeyForView(
        engine,
        warehouse.actor,
        { name: " ", models: {}, capabilities: {} },
        context,
        modules,
      ),
    ).toEqual({ status: "error", message: "keys.create.nameRequired", field: "name" });
    // Warehouse reads contacts only (no delete).
    expect(
      await createKeyForView(
        engine,
        warehouse.actor,
        { name: "x", models: { "crm.contact": "delete" }, capabilities: {} },
        context,
        modules,
      ),
    ).toMatchObject({ status: "error", message: "keys.errors.generic" });
    expect(
      await createKeyForView(
        engine,
        warehouse.actor,
        { name: "x", models: { "core.user": "read" }, capabilities: {} },
        context,
        modules,
      ),
    ).toMatchObject({ status: "error" });
    expect(
      await createKeyForView(
        engine,
        warehouse.actor,
        { name: "x", models: {}, capabilities: { custom_fields: true } },
        context,
        modules,
      ),
    ).toMatchObject({ status: "error" });
    expect(await createKeyForView(engine, warehouse.actor, "nope", context, modules)).toMatchObject(
      {
        status: "error",
      },
    );
  });

  it("presets: read only, read and write with undo, or everything the role has", () => {
    const models = [
      { subject: "a.x", label: "X", max: "delete" as const },
      { subject: "a.y", label: "Y", max: "read" as const },
    ];
    const capabilities = [
      { name: "bulk", label: "B" },
      { name: "undo", label: "U" },
    ];
    expect(presetMap("read", models, capabilities)).toEqual({
      models: { "a.x": "read", "a.y": "read" },
      capabilities: { bulk: false, undo: false },
      moduleTools: false,
    });
    expect(presetMap("write", models, capabilities)).toEqual({
      models: { "a.x": "write", "a.y": "read" },
      capabilities: { bulk: false, undo: true },
      moduleTools: true,
    });
    expect(presetMap("role", models, capabilities)).toEqual({
      models: { "a.x": "delete", "a.y": "read" },
      capabilities: { bulk: true, undo: true },
      moduleTools: true,
    });
  });

  it("is a person's page only", async () => {
    const agent = {
      kind: "agent" as const,
      userId: admin.userId,
      keyId: admin.userId,
      keyName: "x",
    };
    expect(await accessKeysPageData(engine, agent, "mcp", endpoint, context, modules)).toBeNull();
  });

  it("lists and creates REST keys apart from MCP keys, with the same presets (stage 8a)", async () => {
    const rest = "http://127.0.0.1:3300/api/v1";
    const data = await accessKeysPageData(engine, admin.actor, "rest", rest, context, modules);
    expect(data).toMatchObject({ type: "rest", endpoint: rest });
    // The module actions are REST actions too (no module route yet).
    expect(data?.moduleTools).toBe(6);
    const created = await createKeyForView(
      engine,
      admin.actor,
      { type: "rest", name: "ERP REST", ...presetMap("read", data?.models ?? [], []) },
      context,
      modules,
    );
    expect(created.status).toBe("created");
    expect(created.status === "created" ? created.plaintext : "").toMatch(/^wd_rest_/);
    const restKeys = await accessKeysPageData(engine, admin.actor, "rest", rest, context, modules);
    expect(restKeys?.keys.map((key) => key.name)).toContain("ERP REST");
    const mcpKeys = await accessKeysPageData(
      engine,
      admin.actor,
      "mcp",
      endpoint,
      context,
      modules,
    );
    expect(mcpKeys?.keys.map((key) => key.name)).not.toContain("ERP REST");
    expect(
      (await createKeyForView(engine, admin.actor, { type: "ftp", name: "x" }, context, modules))
        .status,
    ).toBe("error");
  });
});
