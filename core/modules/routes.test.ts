// Which module serves a path (core/modules/routes.ts) and the effective enabled state
// (core/modules/enabled.ts): the answers proxy.ts and the app's generic routes share.
import { describe, expect, it } from "vitest";

import { effectiveEnabled } from "./enabled";
import { resolveModuleRoute, resolveModuleSegments } from "./routes";
import type { ModuleManifest } from "./types";

const id = "1b4e28ba-2fa1-11d2-883f-0016d3cca427";
const contact = { subject: "shop.contact", recordPath: "/shop/contacts" };
const stage = { subject: "shop.stage", recordPath: "/settings/shop-stages" };
const hidden = { subject: "shop.hidden" };
const board = { path: "/shop/board", title: "shop.board", component: async () => ({ default: 1 }) };
const shop = {
  id: "shop",
  models: [contact, stage, hidden],
  pages: [board],
} as unknown as ModuleManifest;
const other = { id: "other", dependencies: ["shop"] } as unknown as ModuleManifest;

describe("module routes", () => {
  it("serve a model's list, new record and record, and a module's own page", () => {
    expect(resolveModuleRoute([shop], "/shop/contacts")).toMatchObject({
      kind: "list",
      module: "shop",
      model: contact,
    });
    expect(resolveModuleRoute([shop], "/shop/contacts/new")).toMatchObject({ kind: "create" });
    expect(resolveModuleRoute([shop], `/shop/contacts/${id.toUpperCase()}`)).toMatchObject({
      kind: "record",
      id,
    });
    expect(resolveModuleRoute([shop], "/settings/shop-stages")).toMatchObject({
      kind: "list",
      model: stage,
    });
    expect(resolveModuleRoute([shop], "/shop/board")).toMatchObject({ kind: "page", page: board });
  });

  it("serve nothing else: malformed ids, deeper paths, models without a record page", () => {
    for (const path of [
      "/shop",
      "/shop/contacts/nope",
      `/shop/contacts/${id}/edit`,
      "/shop/contacts/new/x",
      "/shop/board/x",
      "/settings",
      "/unknown",
    ]) {
      expect(resolveModuleRoute([shop], path), path).toBeNull();
    }
  });

  it("resolve the segments of a catch-all route, refusing empty or slashed ones", () => {
    expect(resolveModuleSegments([shop], ["shop", "contacts", "new"])).toMatchObject({
      kind: "create",
    });
    expect(resolveModuleSegments([shop], ["shop", "", "contacts"])).toBeNull();
    expect(resolveModuleSegments([shop], ["shop/contacts"])).toBeNull();
  });
});

describe("effective enabled state", () => {
  it("is the stored flag (default on) with every dependency enabled", () => {
    expect([...effectiveEnabled([shop, other], {})]).toEqual(["shop", "other"]);
    expect([...effectiveEnabled([shop, other], { other: false })]).toEqual(["shop"]);
    // A module whose dependency is off is off too.
    expect([...effectiveEnabled([other, shop], { shop: false })]).toEqual([]);
  });
});
