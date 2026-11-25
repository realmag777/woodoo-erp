import { describe, expect, it } from "vitest";

import type { ModelDefinition } from "../models/types";
import type { ModuleManifest } from "../modules";

import { computePermissionDefaults, computeRolePermissions } from "./defaults";
import { coreCapabilities, roles } from "./types";

const levelOf = (rows: ReturnType<typeof computeRolePermissions>, role: string, subject: string) =>
  rows.find((row) => row.role === role && row.subject === subject)?.level;

function model(subject: string, extra: Partial<ModelDefinition> = {}): ModelDefinition {
  return {
    subject,
    table: "app.x",
    label: { singular: "x.singular", plural: "x.plural" },
    fields: { name: { type: "text", label: "x.name" } },
    list: { columns: ["name"], defaultSort: { field: "name", direction: "asc" } },
    form: { sections: [] },
    search: [],
    filters: [],
    titleField: "name",
    softDelete: true,
    ...extra,
  };
}

const contacts: ModuleManifest = {
  id: "crm",
  name: "crm.module.name",
  version: "1.0.0",
  models: [
    model("crm.contact", {
      permissions: { manager: "delete", sales: "write", readonly: "read" },
    }),
    model("crm.contact_tag", {
      permissions: { manager: "write", sales: "read" },
      keyAccess: false,
    }),
  ],
  permissions: {
    capabilities: ["contacts_import"],
    defaults: { manager: { contacts_import: "write" } },
  },
};

describe("default role permissions", () => {
  it("has one row per role and core capability and core model", () => {
    const rows = computeRolePermissions([], []);
    expect(rows).toHaveLength(roles.length * coreCapabilities.length);
    expect(rows.every((row) => row.kind === "capability")).toBe(true);
    // With the core models (core.user: admin only).
    const withCore = computeRolePermissions([]);
    expect(levelOf(withCore, "admin", "core.user")).toBe("delete");
    expect(levelOf(withCore, "manager", "core.user")).toBe("none");
  });

  it("follows the documented core matrix", () => {
    const rows = computeRolePermissions([]);
    const granted = (role: string) =>
      coreCapabilities.filter((capability) => levelOf(rows, role, capability) === "write");

    expect(granted("admin")).toEqual([...coreCapabilities]);
    expect(granted("manager")).toEqual(["audit", "bulk", "undo"]);
    expect(granted("sales")).toEqual(["undo"]);
    expect(granted("warehouse")).toEqual(["bulk", "undo"]);
    expect(granted("readonly")).toEqual([]);
  });

  it("takes model levels from the definitions and capability levels from the manifest", () => {
    const rows = computeRolePermissions([contacts]);

    expect(levelOf(rows, "admin", "crm.contact")).toBe("delete");
    expect(levelOf(rows, "admin", "contacts_import")).toBe("write");
    expect(levelOf(rows, "manager", "crm.contact")).toBe("delete");
    expect(levelOf(rows, "manager", "contacts_import")).toBe("write");
    expect(levelOf(rows, "sales", "crm.contact")).toBe("write");
    expect(levelOf(rows, "sales", "crm.contact_tag")).toBe("read");
    expect(levelOf(rows, "sales", "contacts_import")).toBe("none");
    expect(levelOf(rows, "warehouse", "crm.contact")).toBe("none");
    expect(levelOf(rows, "readonly", "crm.contact")).toBe("read");
    expect(rows.find((row) => row.subject === "crm.contact")?.kind).toBe("model");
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
      "unknown role in a manifest",
      { ...contacts, permissions: { defaults: { owner: { contacts_import: "read" } } } },
      /unknown role/,
    ],
    [
      "unknown role in a model",
      { ...contacts, models: [model("crm.deal", { permissions: { owner: "read" } as never })] },
      /unknown role/,
    ],
    [
      "undeclared subject",
      { ...contacts, permissions: { defaults: { sales: { invoices: "write" } } } },
      /not declared/,
    ],
    [
      "a model level in the manifest (it belongs in the definition)",
      { ...contacts, permissions: { defaults: { sales: { "crm.contact": "read" } } } },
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

  it("keeps the core admin capabilities and key-less models away from keys", () => {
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
      "core.module_state": false,
      "core.role_permission": false,
      "core.settings": false,
      "core.user": false,
      "crm.contact": true,
      "crm.contact_tag": false,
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
      id: "sales",
      name: "sales.module.name",
      version: "1.0.0",
      models: [model("crm.contact")],
    };
    expect(() => computeRolePermissions([contacts, other])).toThrow(/defaultsInvalid/);
  });
});

describe("people-only models", () => {
  it("never lets keys carry core.user, even if a definition asked for it", async () => {
    const { userModel } = await import("../models/user");
    const subjects = computePermissionDefaults([], [{ ...userModel, keyAccess: true }]).subjects;
    expect(subjects.find((s) => s.subject === "core.user")).toEqual({
      subject: "core.user",
      kind: "model",
      keyAllowed: false,
      // A record page (/settings/users): its records have a timeline.
      timeline: true,
      // No relation to people of its own.
      people: false,
    });
  });

  it("flags the models with a relation to people, and only those", async () => {
    const { userModel } = await import("../models/user");
    const people = computePermissionDefaults(
      [],
      [
        {
          ...userModel,
          subject: "t_people.thing",
          fields: { owner: { type: "relation", label: "a.b", target: "core.user" } },
        },
      ],
    ).subjects;
    expect(people.find((s) => s.subject === "t_people.thing")?.people).toBe(true);
    expect(people.filter((s) => s.people).map((s) => s.subject)).toEqual(["t_people.thing"]);
  });

  it("gives a timeline only to models with a record page", () => {
    const subjects = computePermissionDefaults([]).subjects;
    const timeline = subjects.filter((s) => s.timeline).map((s) => s.subject);
    expect(timeline).toEqual(["core.user"]);
    expect(subjects.find((s) => s.subject === "undo")?.timeline).toBe(false);
  });
});
