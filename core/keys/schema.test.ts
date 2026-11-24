import { describe, expect, it } from "vitest";

import { createKeySchema, keyPermissionsSchema } from "./schema";

describe("key permission map", () => {
  it("grants nothing by default", () => {
    expect(keyPermissionsSchema.parse({})).toEqual({ models: {}, capabilities: {} });
  });

  it("accepts levels per model, booleans per capability and tool", () => {
    const map = {
      models: { contacts: "write", products: "none", "crm.contact": "read" },
      capabilities: { bulk: true, undo: false },
      tools: { contacts_list: true, "sales-report": false },
    };
    expect(keyPermissionsSchema.parse(map)).toEqual(map);
  });

  it.each([
    [{ models: { contacts: "all" } }],
    [{ models: { Contacts: "read" } }],
    [{ capabilities: { bulk: "yes" } }],
    [{ tools: { "contacts.list": true } }],
    [{ admin: true }],
    [{ models: [] }],
    // People-only subjects (DIRECTRICES 2.6), as a model or as a capability.
    [{ models: { "core.user": "read" } }],
    [{ capabilities: { "core.user": true } }],
    [{ models: { "core.settings": "read" } }],
    [{ models: { users: "read" } }],
  ])("rejects %j", (map) => {
    expect(keyPermissionsSchema.safeParse(map).success).toBe(false);
  });
});

describe("key creation input", () => {
  const valid = { type: "mcp", name: "Claude", permissions: {} };

  it("trims the name and defaults to no expiry", () => {
    expect(createKeySchema.parse({ ...valid, name: "  Claude  " })).toMatchObject({
      name: "Claude",
      expiresAt: null,
    });
  });

  it.each([
    [{ ...valid, type: "ftp" }],
    [{ ...valid, name: "" }],
    [{ ...valid, name: "x".repeat(101) }],
    [{ ...valid, expiresAt: new Date(Date.now() - 1000) }],
    [{ ...valid, userId: "someone-else" }],
  ])("rejects %j", (input) => {
    expect(createKeySchema.safeParse(input).success).toBe(false);
  });
});
