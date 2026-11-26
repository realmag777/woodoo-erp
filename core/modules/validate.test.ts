import { describe, expect, it } from "vitest";

import { ModuleError } from "./errors";
import type { ModuleManifest } from "./types";
import { checkUniqueness, validateManifest } from "./validate";

const base = { id: "contacts", name: "contacts.module.name", version: "1.0.0" };

function issuesOf(manifest: unknown): readonly string[] {
  try {
    validateManifest(manifest, 0);
  } catch (error) {
    expect(error).toBeInstanceOf(ModuleError);
    const moduleError = error as ModuleError;
    expect(moduleError.code).toBe("module_manifest_invalid");
    expect(moduleError.messageKey).toBe("errors.modules.manifestInvalid");
    return moduleError.params.issues as readonly string[];
  }
  throw new Error("expected the manifest to be rejected");
}

describe("manifest validation", () => {
  it("accepts a minimal and a full manifest", () => {
    // Untyped on purpose: validation is the runtime check of values TypeScript never saw.
    const full = {
      ...base,
      version: "2.10.3-rc.1+build.5",
      dependencies: ["core_extras"],
      models: [{ subject: "contacts.contact" }, { subject: "contacts.contact_tag" }],
      hooks: ["mcp.tools", "sales.order.confirmed"],
      slots: ["app.menu", "record.contact.tabs"],
      mcpTools: ["contacts_merge", "contacts-export"],
      restRoutes: [{ method: "POST", path: "/contacts/merge" }],
      webhookEvents: ["contacts.contact.merged"],
      permissions: {
        capabilities: ["contacts_merge"],
        keyAllowed: ["contacts_merge"],
        defaults: { sales: { contacts_merge: "write" } },
      },
      api: { find: () => null },
      register: () => {},
    };

    expect(validateManifest(base, 0)).toBe(base);
    expect(validateManifest(full, 0)).toBe(full);
  });

  it.each([
    ["Contacts", "id: invalid_format"],
    ["1contacts", "id: invalid_format"],
    ["con-tacts", "id: invalid_format"],
    ["core", "id: reserved"],
  ])("rejects the id %j", (id, issue) => {
    expect(issuesOf({ ...base, id })).toEqual([issue]);
  });

  it("rejects a version that is not semver and a name that is not an i18n key", () => {
    expect(issuesOf({ ...base, version: "1.0", name: "Contacts" })).toEqual([
      "name: invalid_format",
      "version: invalid_format",
    ]);
  });

  it("rejects wrong list items, duplicates, unknown slots and MCP tool names with dots", () => {
    expect(
      issuesOf({
        ...base,
        dependencies: ["sales", "sales"],
        hooks: ["NoDots"],
        slots: ["app.sidebar"],
        mcpTools: ["contacts.merge"],
        restRoutes: [{ method: "TRACE", path: "contacts" }],
        webhookEvents: [42],
      }),
    ).toEqual([
      "dependencies: duplicate",
      "hooks.0: invalid_format",
      "slots.0: unknown_slot",
      "mcpTools.0: invalid_format",
      "restRoutes.0.method: invalid_value",
      "restRoutes.0.path: invalid_format",
      "webhookEvents.0: invalid_type",
    ]);
  });

  it("rejects models that are not definitions or not the module own", () => {
    expect(
      issuesOf({ ...base, models: ["contact", { subject: "crm.contact" }, { subject: "nodot" }] }),
    ).toEqual(["models.0: not_a_model", "models.2: not_a_model"]);
    expect(issuesOf({ ...base, models: [{ subject: "crm.contact" }] })).toEqual([
      "models.0: subject_not_owned",
    ]);
  });

  it("accepts pages of the module's own with static paths, and rejects anything else", () => {
    const page = { path: "/contacts/board", title: "contacts.board", component: async () => ({}) };
    expect(() => validateManifest({ ...base, pages: [page] }, 0)).not.toThrow();
    expect(
      issuesOf({ ...base, pages: [{ ...page, path: "/contacts/[id]" }] }).length,
    ).toBeGreaterThan(0);
    expect(issuesOf({ ...base, pages: [{ ...page, path: "/" }] }).length).toBeGreaterThan(0);
    expect(issuesOf({ ...base, pages: [{ ...page, title: "other.board" }] })).toEqual([
      "pages.0: title_not_owned",
    ]);
    expect(issuesOf({ ...base, pages: [page, page] })).toEqual(["pages: duplicate"]);
    expect(issuesOf({ ...base, pages: [{ ...page, component: "x" }] })).toEqual([
      "pages.0.component: not_function",
    ]);
  });

  it("accepts catalogs by language and rejects anything else", () => {
    expect(() =>
      validateManifest({ ...base, messages: { es: { menu: { a: "A" } }, en: {} } }, 0),
    ).not.toThrow();
    expect(issuesOf({ ...base, messages: { español: {} } })).toHaveLength(1);
    expect(issuesOf({ ...base, messages: { es: "texto" } })).toEqual(["messages.es: not_object"]);
    expect(issuesOf({ ...base, messages: { es: [] } })).toEqual(["messages.es: not_object"]);
  });

  it("rejects unknown keys, so a typo in a field name is not silently ignored", () => {
    expect(issuesOf({ ...base, dependancies: ["sales"] })).toEqual([
      "(manifest): unrecognized_keys",
    ]);
  });

  it("rejects a permission level that does not exist", () => {
    expect(issuesOf({ ...base, permissions: { defaults: { sales: { contact: "all" } } } })).toEqual(
      ["permissions.defaults.sales.contact: invalid_value"],
    );
  });

  it("requires the public API to be an object of functions and register to be a function", () => {
    expect(issuesOf({ ...base, api: { version: 1 }, register: "yes" })).toEqual([
      "api: not_functions",
      "register: not_function",
    ]);
  });

  it("names the module, or its position when it has no usable id", () => {
    try {
      validateManifest({ name: "x.y" }, 3);
    } catch (error) {
      expect((error as ModuleError).params.module).toBe("#3");
      expect((error as ModuleError).message).toContain("#3");
      return;
    }
    throw new Error("expected the manifest to be rejected");
  });
});

describe("uniqueness across modules", () => {
  it("rejects two modules with the same id", () => {
    expect(() => checkUniqueness([base, { ...base, version: "2.0.0" }])).toThrow(
      expect.objectContaining({ code: "module_duplicate_id", params: { module: "contacts" } }),
    );
  });

  it.each([
    ["model", { models: [{ subject: "shared.contact" }] }],
    ["mcpTool", { mcpTools: ["contacts_merge"] }],
    ["restRoute", { restRoutes: [{ method: "GET", path: "/x" }] }],
    ["path", { pages: [{ path: "/shop/board" }] }],
  ] as const)("rejects two modules declaring the same %s", (kind, declaration) => {
    const first = { ...base, ...declaration };
    const second = { ...base, id: "crm", ...declaration };

    expect(() => checkUniqueness([first, second] as unknown as ModuleManifest[])).toThrow(
      expect.objectContaining({
        code: "module_conflict",
        params: expect.objectContaining({ kind, modules: ["contacts", "crm"] }),
      }),
    );
  });

  it("rejects a page address another module serves with a model, or a model's new-record page", () => {
    const shop = {
      ...base,
      id: "shop",
      models: [{ subject: "shop.item", recordPath: "/shop/items" }],
    };
    const board = (path: string) => ({ ...base, id: "board", pages: [{ path }] });
    for (const path of ["/shop/items", "/shop/items/new"]) {
      expect(
        () => checkUniqueness([shop, board(path)] as unknown as ModuleManifest[]),
        path,
      ).toThrow(
        expect.objectContaining({
          code: "module_conflict",
          params: expect.objectContaining({ kind: "path", name: path }),
        }),
      );
    }
    // A page next to a model's pages is fine (e.g. /shop/items/mine).
    expect(() =>
      checkUniqueness([shop, board("/shop/items/mine")] as unknown as ModuleManifest[]),
    ).not.toThrow();
  });

  it("rejects a module address that belongs to the core", () => {
    for (const path of [
      "/settings/company",
      "/settings/users",
      "/settings/users/team",
      "/login",
      "/api/things",
    ]) {
      const manifest = { ...base, pages: [{ path }] } as unknown as ModuleManifest;
      expect(() => checkUniqueness([manifest]), path).toThrow(
        expect.objectContaining({
          code: "module_path_reserved",
          params: { module: "contacts", path },
        }),
      );
    }
    const settingsModel = {
      ...base,
      models: [{ subject: "contacts.thing", recordPath: "/settings/modules" }],
    } as unknown as ModuleManifest;
    expect(() => checkUniqueness([settingsModel])).toThrow(
      expect.objectContaining({ code: "module_path_reserved" }),
    );
  });
});
