// The app menu (docs/design.md 11.1, DIRECTRICES 1.5, 1.7): building the items from `app.menu`
// entries (sorting, sections, duplicates), the core's own items, filtering by permission and
// module state through the slot registry, which item is current, and the breadcrumbs.
import { describe, expect, it } from "vitest";

import type { Permission, PermissionChecker } from "../permissions/types";
import { createSlots, type SlotEntry } from "../slots";

import { breadcrumbsFor, visibleCrumbLabels } from "./breadcrumbs";
import { coreMenuItems, menuItemsOf, registerCoreMenu } from "./menu";
import { currentHref, isUnder } from "./paths";

type Grants = ReadonlySet<string>;
const checker: PermissionChecker<Grants> = {
  can: (grants, { subject, level }: Permission) => grants.has(`${subject}:${level}`),
};

const Icon = () => null;

function setup(isEnabled?: (owner: string) => boolean) {
  const slots = createSlots<Grants>({ permissions: checker, ...(isEnabled ? { isEnabled } : {}) });
  registerCoreMenu(slots);
  return slots;
}

function link(href: string, label: string, section?: "main" | "end") {
  return { i18nKeys: [label], link: { href, label, ...(section ? { section } : {}) } };
}

describe("menu items", () => {
  it("give the core's Panel first and Settings at the end, for everyone", async () => {
    const slots = setup();
    const items = menuItemsOf(await slots.getSlotEntries("app.menu", new Set()));
    expect(items.map((item) => [item.href, item.label, item.section, item.owner])).toEqual([
      ["/", "shell.menu.dashboard", "main", "core"],
      ["/settings", "shell.menu.settings", "end", "core"],
    ]);
    expect(coreMenuItems.map((item) => item.icon)).toEqual(["LayoutDashboard", "Settings"]);
    // The icons load on first render.
    const icon = items[0]?.icon as { lazy: () => Promise<{ default: unknown }> };
    expect(typeof (await icon.lazy()).default).toBe("object");
  });

  it("sort module items by priority between the core's, filtered by permission and state", async () => {
    const slots = setup((owner) => owner !== "off");
    const crm = slots.forOwner("crm");
    crm.registerSlot("app.menu", Icon, {
      priority: 20,
      permission: { subject: "crm.contact", level: "read" },
      ...link("/crm/contacts", "crm.menu.contacts"),
    });
    slots.forOwner("sales").registerSlot("app.menu", Icon, {
      priority: 10,
      ...link("/sales/orders", "sales.menu.orders"),
    });
    slots.forOwner("audit").registerSlot("app.menu", Icon, {
      priority: 5,
      ...link("/audit", "audit.menu.log", "end"),
    });
    slots.forOwner("off").registerSlot("app.menu", Icon, link("/off", "off.menu.x"));

    const hrefs = async (grants: Grants) =>
      menuItemsOf(await slots.getSlotEntries("app.menu", grants)).map((item) => item.href);
    expect(await hrefs(new Set())).toEqual(["/", "/sales/orders", "/audit", "/settings"]);
    expect(await hrefs(new Set(["crm.contact:read"]))).toEqual([
      "/",
      "/sales/orders",
      "/crm/contacts",
      "/audit",
      "/settings",
    ]);
  });

  it("keep the first entry of a path and ignore entries of other slots", () => {
    const entry = (owner: string, href: string, priority: number): SlotEntry => ({
      slot: "app.menu",
      owner,
      component: Icon,
      priority,
      link: { href, label: `${owner}.menu.x` },
    });
    const items = menuItemsOf([
      entry("a", "/x", 1),
      entry("b", "/x", 2),
      { slot: "dashboard.widgets", owner: "c", component: Icon, priority: 1 },
      { slot: "app.menu", owner: "d", component: Icon, priority: 1 },
    ]);
    expect(items.map((item) => [item.owner, item.href, item.section])).toEqual([
      ["a", "/x", "main"],
    ]);
  });

  it("refuse a menu entry without an on-site link or with a label it does not list", () => {
    const slots = setup();
    const register = (options: object) => () =>
      slots.registerSlot("app.menu", Icon, options as never);
    expect(register({ i18nKeys: ["a.b"] })).toThrow(
      expect.objectContaining({ code: "slot_link_invalid" }),
    );
    expect(register({ i18nKeys: ["a.b"], link: { href: "/x", label: "a.c" } })).toThrow(
      expect.objectContaining({ code: "slot_link_invalid" }),
    );
    for (const href of [
      "https://evil.test",
      "//evil.test",
      "/\\evil",
      "javascript:x",
      "/..//evil",
      "x",
      "/a b",
    ]) {
      expect(register({ i18nKeys: ["a.b"], link: { href, label: "a.b" } }), href).toThrow(
        expect.objectContaining({ code: "slot_link_invalid" }),
      );
    }
    expect(register({ link: { href: "/x", label: "a.b" } })).toThrow(
      expect.objectContaining({ code: "slot_keys_required" }),
    );
    expect(register({ i18nKeys: ["a.b"], link: { href: "/x?y=1", label: "a.b" } })).not.toThrow();
  });
});

describe("current item", () => {
  it("match the path or below it; the dashboard only itself", () => {
    expect(isUnder("/", "/")).toBe(true);
    expect(isUnder("/settings", "/")).toBe(false);
    expect(isUnder("/settings/users/1", "/settings")).toBe(true);
    expect(isUnder("/settingsx", "/settings")).toBe(false);
  });

  it("pick the longest matching href", () => {
    const hrefs = ["/", "/settings", "/settings/users"];
    expect(currentHref("/settings/users/abc", hrefs)).toBe("/settings/users");
    expect(currentHref("/settings/company", hrefs)).toBe("/settings");
    expect(currentHref("/", hrefs)).toBe("/");
    expect(currentHref("/nowhere", hrefs)).toBeNull();
    // A filtered list in the menu is current while the address holds its filter (round 2, C11).
    const sales = ["/sales/orders?f=draft&f=sent", "/sales/orders"];
    expect(currentHref("/sales/orders", sales, new URLSearchParams("f=draft&f=sent&q=x"))).toBe(
      sales[0],
    );
    expect(currentHref("/sales/orders", sales, new URLSearchParams("f=draft"))).toBe(sales[1]);
    expect(currentHref("/sales/orders/1", sales, new URLSearchParams("f=draft&f=sent"))).toBe(
      sales[1],
    );
    const quotes = {
      paths: { "/": "Panel", "/sales/orders": "Pedidos", [sales[0] as string]: "Presupuestos" },
      records: {},
    };
    expect(breadcrumbsFor("/sales/orders", quotes, new URLSearchParams("f=sent&f=draft"))).toEqual([
      { href: "/", label: "Panel" },
      { href: sales[0], label: "Presupuestos" },
    ]);
    expect(breadcrumbsFor("/sales/orders", quotes).at(-1)?.label).toBe("Pedidos");
  });
});

describe("breadcrumbs", () => {
  const labels = {
    paths: { "/": "Panel", "/settings": "Ajustes", "/settings/users": "Usuarios" },
    records: { "/settings/users": "Usuario" },
  };

  it("lead from the dashboard to the current page", () => {
    expect(breadcrumbsFor("/", labels)).toEqual([{ href: "/", label: "Panel" }]);
    expect(breadcrumbsFor("/settings/users", labels)).toEqual([
      { href: "/", label: "Panel" },
      { href: "/settings", label: "Ajustes" },
      { href: "/settings/users", label: "Usuarios" },
    ]);
  });

  it("name a record page by its model and skip unknown segments", () => {
    const id = "6f1c3a52-6a4b-4d2e-9f41-8d0e3c2b1a00";
    expect(breadcrumbsFor(`/settings/users/${id}`, labels).at(-1)).toEqual({
      href: `/settings/users/${id}`,
      label: "Usuario",
    });
    expect(breadcrumbsFor("/settings/nothing/here", labels)).toEqual([
      { href: "/", label: "Panel" },
      { href: "/settings", label: "Ajustes" },
    ]);
    expect(breadcrumbsFor("/x", { paths: {}, records: {} })).toEqual([]);
  });
});

describe("breadcrumb labels", () => {
  it("name only what the person may open", async () => {
    const granted = new Set(["core.user:read", "x.stage:read"]);
    const labels = await visibleCrumbLabels({
      menu: [
        { href: "/", label: "Panel" },
        { href: "/settings", label: "Ajustes" },
      ],
      sections: [
        { href: "/settings/profile", label: "k.profile" },
        {
          href: "/settings/company",
          label: "k.company",
          permission: { subject: "settings", level: "write" },
        },
        {
          href: "/settings/users",
          label: "k.users",
          permission: { subject: "core.user", level: "read" },
        },
      ],
      models: [
        {
          subject: "core.user",
          recordPath: "/settings/users",
          label: { singular: "k.user", plural: "k.users.plural" },
        },
        { subject: "crm.contact", recordPath: "/crm/contacts", label: { singular: "k.contact" } },
        {
          subject: "x.stage",
          recordPath: "/settings/x-stages",
          label: { singular: "k.stage", plural: "k.stages" },
        },
        { subject: "core.settings", label: { singular: "k.settings" } },
      ],
      can: ({ subject, level }) => granted.has(`${subject}:${level}`),
      translate: (key) => `t:${key}`,
    });
    expect(labels).toEqual({
      paths: {
        // A model's list is named by its plural, unless a section or menu item names the path.
        "/settings/x-stages": "t:k.stages",
        "/settings/profile": "t:k.profile",
        "/settings/users": "t:k.users",
        "/": "Panel",
        "/settings": "Ajustes",
      },
      records: { "/settings/users": "t:k.user", "/settings/x-stages": "t:k.stage" },
    });
  });
});
