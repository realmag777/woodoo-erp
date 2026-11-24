import { describe, expect, it } from "vitest";

import type { ModuleManifest } from "../modules";

import { computePermissionDefaults, computeRolePermissions } from "./defaults";
import { coreCapabilities, roles } from "./types";

const levelOf = (rows: ReturnType<typeof computeRolePermissions>, role: string, subject: string) =>
  rows.find((row) => row.role === role && row.subject === subject)?.level;

const contacts: ModuleManifest = {
  id: "contacts",
  name: "contacts.module.name",
  version: "1.0.0",
  models: ["contacts", "contact_tags"],
  permissions: {
    capabilities: ["contacts_import"],
    defaults: {
      manager: { contacts: "delete", contact_tags: "write", contacts_import: "write" },
      sales: { contacts: "write", contact_tags: "read" },
      readonly: { contacts: "read" },
      admin: { contacts: "read" }, // ignored: the admin always has everything
    },
  },
};

describe("default role permissions", () => {
  it("has one row per role and core capability", () => {
    const rows = computeRolePermissions([]);
    expect(rows).toHaveLength(roles.length * coreCapabilities.length);
    expect(rows.every((row) => row.kind === "capability")).toBe(true);
  });

  it("follows the documented core matrix", () => {
    const rows = computeRolePermissions([]);
    const granted = (role: string) =>
      coreCapabilities.filter((capability) => levelOf(rows, role, capability) === "write");

    expect(granted("admin")).toEqual([...coreCapabilities]);
    expect(granted("manager")).toEqual(["audit", "custom_fields", "bulk", "undo"]);
    expect(granted("sales")).toEqual(["undo"]);
    expect(granted("warehouse")).toEqual(["bulk", "undo"]);
    expect(granted("readonly")).toEqual([]);
    expect(rows.every((row) => row.level === "write" || row.level === "none")).toBe(true);
  });

  it("adds module models and capabilities with their defaults, none elsewhere", () => {
    const rows = computeRolePermissions([contacts]);

    expect(levelOf(rows, "admin", "contacts")).toBe("delete");
    expect(levelOf(rows, "admin", "contacts_import")).toBe("write");
    expect(levelOf(rows, "manager", "contacts")).toBe("delete");
    expect(levelOf(rows, "sales", "contacts")).toBe("write");
    expect(levelOf(rows, "sales", "contact_tags")).toBe("read");
    expect(levelOf(rows, "sales", "contacts_import")).toBe("none");
    expect(levelOf(rows, "warehouse", "contacts")).toBe("none");
    expect(levelOf(rows, "readonly", "contacts")).toBe("read");
    expect(rows.find((row) => row.subject === "contacts")?.kind).toBe("model");
    expect(rows.find((row) => row.subject === "contacts_import")?.kind).toBe("capability");
  });

  it("is deterministic (sorted by role, then subject)", () => {
    const rows = computeRolePermissions([contacts]);
    expect(computeRolePermissions([contacts])).toEqual(rows);
    const keys = rows.map((row) => `${row.role}:${row.subject}`);
    expect(keys).toEqual([...keys].sort());
  });

  it.each([
    [
      "unknown role",
      { ...contacts, permissions: { defaults: { owner: { contacts: "read" } } } },
      /unknown role/,
    ],
    [
      "undeclared subject",
      { ...contacts, permissions: { defaults: { sales: { invoices: "read" } } } },
      /not declared/,
    ],
    [
      "capability level other than none/write",
      {
        ...contacts,
        permissions: {
          capabilities: ["contacts_import"],
          defaults: { sales: { contacts_import: "read" } },
        },
      },
      /takes "none" or "write"/,
    ],
    [
      "capability named like a core capability",
      { ...contacts, permissions: { capabilities: ["bulk"] } },
      /declared twice/,
    ],
  ] as const)("rejects %s", (_, manifest, message) => {
    expect(() => computeRolePermissions([manifest as ModuleManifest])).toThrow(
      expect.objectContaining({
        code: "permission_defaults_invalid",
        params: expect.objectContaining({ problem: expect.stringMatching(message) }),
      }),
    );
  });

  it("keeps the core admin capabilities away from keys and follows keyAllowed", () => {
    const withKeys: ModuleManifest = {
      ...contacts,
      permissions: {
        capabilities: ["contacts_import", "contacts_pipeline_admin"],
        keyAllowed: ["contacts_import"],
      },
    };
    const keyAllowed = Object.fromEntries(
      computePermissionDefaults([withKeys]).subjects.map((s) => [s.subject, s.keyAllowed]),
    );

    expect(keyAllowed).toEqual({
      audit: false,
      bulk: true,
      contact_tags: false,
      contacts: false,
      contacts_import: true,
      contacts_pipeline_admin: false,
      custom_fields: true,
      modules: false,
      settings: false,
      undo: true,
      users: false,
    });
  });

  it("rejects keyAllowed for a capability the module does not declare", () => {
    const bad: ModuleManifest = {
      ...contacts,
      permissions: { capabilities: ["contacts_import"], keyAllowed: ["users"] },
    };
    expect(() => computePermissionDefaults([bad])).toThrow(
      expect.objectContaining({
        code: "permission_defaults_invalid",
        params: expect.objectContaining({ problem: expect.stringMatching(/keyAllowed "users"/) }),
      }),
    );
  });

  it("rejects the same subject from two modules", () => {
    const other: ModuleManifest = {
      id: "crm",
      name: "crm.module.name",
      version: "1.0.0",
      models: ["contacts"],
    };
    expect(() => computeRolePermissions([contacts, other])).toThrow(/defaultsInvalid/);
  });
});
