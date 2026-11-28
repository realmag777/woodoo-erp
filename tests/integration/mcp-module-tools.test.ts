// Module tools through the gateway (DIRECTRICES 6.2, 2.6, 1.7): a module's tool from the filter
// `mcp.tools` is offered only to a key whose map names it, answers as data, and disappears with
// its module. The same for a module's REST route (`rest.routes`, 10.2, stage 8a).
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { closeDb } from "@/core/db";
import { createEngine, type Engine } from "@/core/engine";
import { createKey } from "@/core/keys";
import { DATA_NOTE } from "@/core/mcp/answers";
import { createMemoryModuleStateStore } from "@/core/modules";
import { fixtureAlpha } from "@/tests/fixtures/modules/fixture_alpha/manifest";
import { fixtureBeta } from "@/tests/fixtures/modules/fixture_beta/manifest";
import {
  closeFixtureDb,
  createTestUser,
  deleteTestUsers,
  skipDb,
  type TestUser,
} from "@/tests/helpers/db";
import { callTool, connectMcp } from "@/tests/helpers/mcp";
import { restClient } from "@/tests/helpers/rest";

const manifests = [fixtureAlpha, fixtureBeta];

describe.skipIf(skipDb)("MCP module tools", () => {
  let engine: Engine;
  let owner: TestUser;
  const clients: Client[] = [];

  beforeAll(async () => {
    engine = await createEngine(manifests, { moduleState: createMemoryModuleStateStore() });
    owner = await createTestUser("manager");
  });

  afterAll(async () => {
    await Promise.all(clients.map((client) => client.close().catch(() => undefined)));
    await deleteTestUsers([owner]);
    await closeFixtureDb();
    await closeDb();
  });

  async function connect(tools: Record<string, boolean>) {
    const created = await createKey(owner.actor, "mcp", "módulos", { tools });
    const client = await connectMcp(engine, created.plaintext, { manifests });
    clients.push(client);
    return client;
  }

  it("is offered only when the key names it, and answers as data", async () => {
    const named = await connect({ fixture_beta_list: true });
    const unnamed = await connect({});
    expect((await named.listTools()).tools.map((tool) => tool.name)).toContain("fixture_beta_list");
    expect((await unnamed.listTools()).tools.map((tool) => tool.name)).not.toContain(
      "fixture_beta_list",
    );

    const answer = await callTool(named, "fixture_beta_list");
    expect(answer.body).toEqual({ note: DATA_NOTE, data: { items: ["uno", "dos"] } });
    expect((await callTool(unnamed, "fixture_beta_list")).body.error?.code).toBe("unknown_tool");
  });

  it("disappears while its module is disabled", async () => {
    const named = await connect({ fixture_beta_list: true });
    await engine.modules.setEnabled("fixture_beta", false, owner.actor);
    try {
      expect((await named.listTools()).tools.map((tool) => tool.name)).not.toContain(
        "fixture_beta_list",
      );
    } finally {
      await engine.modules.setEnabled("fixture_beta", true, owner.actor);
    }
  });

  it("serves a module's REST route to a key that names it, and lists it in OpenAPI", async () => {
    const rest = restClient(engine, manifests);
    const named = (
      await createKey(owner.actor, "rest", "ruta", { tools: { fixture_beta_items: true } })
    ).plaintext;
    const unnamed = (await createKey(owner.actor, "rest", "sin ruta", {})).plaintext;
    const answer = await rest("GET", "/fixture_beta/items", { key: named });
    expect(answer.status).toBe(200);
    expect(answer.body).toEqual({ data: { items: ["uno", "dos"] } });
    expect((await rest("GET", "/fixture_beta/items", { key: unnamed })).status).toBe(403);
    expect((await rest("POST", "/fixture_beta/items", { key: named })).status).toBe(404);
    const document = await rest("GET", "/openapi.json", { key: named });
    expect(Object.keys((document.body.paths as Record<string, unknown>) ?? {})).toContain(
      "/fixture_beta/items",
    );
    // A module action is the module's MCP tool, only for a key that names it.
    const action = (
      await createKey(owner.actor, "rest", "acción", { tools: { fixture_beta_list: true } })
    ).plaintext;
    expect((await rest("POST", "/actions/fixture_beta_list", { key: action })).body).toEqual({
      data: { items: ["uno", "dos"] },
    });

    await engine.modules.setEnabled("fixture_beta", false, owner.actor);
    try {
      expect((await rest("GET", "/fixture_beta/items", { key: named })).status).toBe(404);
    } finally {
      await engine.modules.setEnabled("fixture_beta", true, owner.actor);
    }
  });
});
