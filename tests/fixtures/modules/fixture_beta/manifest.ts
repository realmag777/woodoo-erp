import { defineModule } from "@/core/modules";

import { BetaMenuItem, BetaRecordAction } from "./components";
import "./hooks";

// Fills every kind of extension point, so one test can check that a disabled module
// contributes none of them.
export const fixtureBeta = defineModule({
  id: "fixture_beta",
  name: "fixture_beta.module.name",
  version: "0.2.0-beta.1",
  dependencies: ["fixture_alpha"],
  hooks: [
    "fixture_alpha.ping",
    "fixture_alpha.greeting",
    "fixture_alpha.created",
    "mcp.tools",
    "rest.routes",
    "timeline.entries",
  ],
  slots: ["app.menu", "dashboard.widgets", "record.fixture_thing.actions"],
  mcpTools: ["fixture_beta_list"],
  restRoutes: [{ method: "GET", path: "/fixture_beta/items" }],
  webhookEvents: ["fixture_beta.done"],
  register(ctx) {
    ctx.addAction("fixture_alpha.ping", (log) => {
      log.push("fixture_beta");
    });
    // Uses its dependency's public API, never its internals (DIRECTRICES 1.3).
    ctx.addFilter("fixture_alpha.greeting", (value, name) => {
      return `${value} +beta(${ctx.getModuleApi("fixture_alpha").greet(name)})`;
    });
    ctx.on("fixture_alpha.created", ({ seen }) => {
      seen.push("fixture_beta");
    });

    ctx.addFilter("mcp.tools", (tools) => [
      ...tools,
      {
        name: "fixture_beta_list",
        description: "List the fixture's items. Read-only.",
        inputSchema: { type: "object", properties: {}, additionalProperties: false },
        write: false,
        run: async () => ({ kind: "data", data: { items: ["uno", "dos"] } }),
      },
    ]);
    ctx.addFilter("rest.routes", (routes) => [
      ...routes,
      {
        method: "GET",
        path: "/fixture_beta/items",
        name: "fixture_beta_items",
        description: "List the fixture's items. Read-only.",
        write: false,
        run: async () => ({ kind: "data", data: { items: ["uno", "dos"] } }),
      },
    ]);
    ctx.addFilter("timeline.entries", (entries, target) => [
      ...entries,
      {
        id: `fixture_beta.note-${target.recordId}`,
        at: "2026-01-01T00:00:00.000Z",
        kind: "note",
        summaryKey: "fixture_beta.timeline.note",
        summaryParams: { model: target.model },
      },
    ]);

    ctx.registerSlot("app.menu", BetaMenuItem, {
      priority: 20,
      i18nKeys: ["fixture_beta.menu.items"],
      link: { href: "/fixture-beta", label: "fixture_beta.menu.items" },
    });
    ctx.registerSlot("dashboard.widgets", { lazy: () => import("./widget") });
    ctx.registerSlot("record.fixture_thing.actions", BetaRecordAction, {
      permission: { subject: "fixture_thing", level: "write" },
    });
  },
});
