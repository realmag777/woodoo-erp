import { defineModule } from "@/core/modules";

import { fixtureAlphaApi } from "./api";
import "./hooks";

export const fixtureAlpha = defineModule({
  id: "fixture_alpha",
  name: "fixture_alpha.module.name",
  version: "1.0.0",
  models: ["fixture_thing"],
  hooks: ["fixture_alpha.ping", "fixture_alpha.greeting", "fixture_alpha.created"],
  webhookEvents: ["fixture_alpha.created"],
  permissions: {
    defaults: { admin: { fixture_thing: "delete" }, readonly: { fixture_thing: "read" } },
  },
  api: fixtureAlphaApi,
  register(ctx) {
    ctx.addAction("fixture_alpha.ping", (log) => {
      log.push("fixture_alpha");
    });
    ctx.addFilter("fixture_alpha.greeting", (value) => `${value} +alpha`);
    ctx.on("fixture_alpha.created", ({ seen }) => {
      seen.push("fixture_alpha");
    });
  },
});
