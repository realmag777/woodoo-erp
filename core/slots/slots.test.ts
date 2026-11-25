import { describe, expect, expectTypeOf, it } from "vitest";

import type { Permission, PermissionChecker } from "../permissions/types";

import { createSlots, isOnSitePath, isSlotName, type SlotComponent, type SlotName } from "./index";

// A fake checker: the context is the set of "subject:level" grants the user has.
type FakeCtx = ReadonlySet<string>;
const fakePermissions: PermissionChecker<FakeCtx> = {
  can: async (grants, { subject, level }: Permission) => grants.has(`${subject}:${level}`),
};

const component = (label: string): SlotComponent => {
  const Component = () => label;
  return Component;
};

function setup(isEnabled?: (owner: string) => boolean) {
  return createSlots<FakeCtx>({
    permissions: fakePermissions,
    ...(isEnabled ? { isEnabled } : {}),
  });
}

const labels = async (slots: ReturnType<typeof setup>, slot: SlotName, ctx: FakeCtx) =>
  (await slots.getSlotEntries(slot, ctx)).map((entry) => {
    const render = entry.component as () => string;
    return render();
  });

describe("slots", () => {
  it("sort entries by priority, equal priority in registration order", async () => {
    const slots = setup();
    slots.registerSlot("app.topbar", component("b"));
    slots.registerSlot("app.topbar", component("a"), { priority: 1 });
    slots.registerSlot("app.topbar", component("c"));
    slots.registerSlot("app.topbar", component("d"), { priority: 50 });

    expect(await labels(slots, "app.topbar", new Set())).toEqual(["a", "b", "c", "d"]);
  });

  it("keep slots apart and return nothing for an empty slot", async () => {
    const slots = setup();
    slots.registerSlot("app.topbar", component("top"));

    expect(await labels(slots, "app.topbar", new Set())).toEqual(["top"]);
    expect(await slots.getSlotEntries("settings.sections", new Set())).toEqual([]);
  });

  it("filter entries by permission through the checker", async () => {
    const slots = setup();
    slots.registerSlot("record.contacts.actions", component("open"));
    slots.registerSlot("record.contacts.actions", component("edit"), {
      permission: { subject: "contacts", level: "write" },
    });
    slots.registerSlot("record.contacts.actions", component("delete"), {
      permission: { subject: "contacts", level: "delete" },
    });

    const slot = "record.contacts.actions";
    expect(await labels(slots, slot, new Set())).toEqual(["open"]);
    expect(await labels(slots, slot, new Set(["contacts:write"]))).toEqual(["open", "edit"]);
    expect(await labels(slots, slot, new Set(["contacts:write", "contacts:delete"]))).toEqual([
      "open",
      "edit",
      "delete",
    ]);
  });

  it("leave out entries of disabled owners; the core is never disabled", async () => {
    const slots = setup((owner) => owner === "on_module");
    slots.registerSlot("dashboard.widgets", component("core"));
    slots.forOwner("on_module").registerSlot("dashboard.widgets", component("on"));
    slots.forOwner("off_module").registerSlot("dashboard.widgets", component("off"));

    const entries = await slots.getSlotEntries("dashboard.widgets", new Set());
    expect(entries.map((entry) => entry.owner)).toEqual(["core", "on_module"]);
  });

  it("record owner, priority, permission and a lazy component reference", async () => {
    const slots = setup();
    const lazy = { lazy: async () => ({ default: () => null }) };
    const permission = { subject: "settings", level: "write" } as const;
    const i18nKeys = ["mod.settings.title"];
    slots
      .forOwner("mod")
      .registerSlot("settings.sections", lazy, { priority: 3, permission, i18nKeys });

    expect(await slots.getSlotEntries("settings.sections", new Set(["settings:write"]))).toEqual([
      {
        slot: "settings.sections",
        owner: "mod",
        component: lazy,
        priority: 3,
        permission,
        i18nKeys,
      },
    ]);
  });

  it("keep a widget's span on dashboard widgets only, and a link on menu entries only", () => {
    const slots = setup();
    slots.registerSlot("dashboard.widgets", component("w"), { span: 6 });
    slots.registerSlot("dashboard.widgets", component("v"));
    slots.registerSlot("app.topbar", component("t"), {
      span: 12,
      link: { href: "/x", label: "a.b" },
    });
    expect(slots.listEntries().map((entry) => [entry.slot, entry.span, entry.link])).toEqual([
      ["dashboard.widgets", 6, undefined],
      ["dashboard.widgets", undefined, undefined],
      ["app.topbar", undefined, undefined],
    ]);
  });

  it("lay out record tabs from their id and label, refusing a tab without them", async () => {
    const slots = setup();
    slots.registerSlot("record.crm_x.contact.tabs" as SlotName, component("never"), {
      i18nKeys: ["x.tabs.deals"],
      tab: { id: "deals", label: "x.tabs.deals" },
    });
    expect(await labels(slots, "record.crm_x.contact.tabs" as SlotName, new Set())).toEqual([
      "never",
    ]);
    expect(
      (await slots.getSlotEntries("record.crm_x.contact.tabs" as SlotName, new Set()))[0]?.tab,
    ).toEqual({ id: "deals", label: "x.tabs.deals" });
    const refused = [
      undefined,
      { id: "Deals", label: "x.tabs.deals" },
      { id: "activity", label: "x.tabs.deals" },
      { id: "details", label: "x.tabs.deals" },
      { id: "deals", label: "x.tabs.other" },
    ];
    for (const tab of refused) {
      expect(
        () =>
          slots.registerSlot("record.contact.tabs", component("x"), {
            i18nKeys: ["x.tabs.deals"],
            ...(tab ? { tab } : {}),
          }),
        JSON.stringify(tab),
      ).toThrow(expect.objectContaining({ code: "slot_tab_invalid" }));
    }
    // Other slots ignore the option.
    slots.registerSlot("app.topbar", component("t"), { tab: { id: "x", label: "y" } });
    expect((await slots.getSlotEntries("app.topbar", new Set()))[0]?.tab).toBeUndefined();
  });

  it("reject a slot name that only the type system would let through", () => {
    const slots = setup();
    // Model ids must be lowercase words; `${string}` alone would accept anything.
    const register = () => slots.registerSlot("record.Bad Model.tabs", component("x"));

    expect(register).toThrow(expect.objectContaining({ code: "slot_invalid_name" }));
  });

  it("recognise core and model slot names", () => {
    for (const name of [
      "app.menu",
      "app.topbar",
      "dashboard.widgets",
      "settings.sections",
      "record.sales_order.actions",
      "record.contacts.tabs",
      "list.products.columns",
      "form.invoices.fields",
    ]) {
      expect(isSlotName(name), name).toBe(true);
    }
    for (const name of ["app.menuu", "record.contacts.action", "list..columns", "form.x.field"]) {
      expect(isSlotName(name), name).toBe(false);
    }
  });

  it("type slot names", () => {
    expectTypeOf<"record.contacts.tabs">().toExtend<SlotName>();
    expectTypeOf<"list.products.columns">().toExtend<SlotName>();
    const notCalled = [
      // @ts-expect-error -- misspelled core slot
      () => setup().registerSlot("app.menuu", component("x")),
      // @ts-expect-error -- unknown model slot kind
      () => setup().registerSlot("record.contacts.buttons", component("x")),
      () =>
        setup().registerSlot("app.menu", component("x"), {
          // @ts-expect-error -- "none" is not a level a slot can require
          permission: { subject: "a", level: "none" },
        }),
    ];
    expect(notCalled).toHaveLength(3);
  });
});

describe("on-site paths of menu links and palette commands", () => {
  it("accept paths of this site, with a query or fragment", () => {
    for (const href of [
      "/",
      "/crm/contacts",
      "/settings/users?q=ana",
      "/a#b",
      "/a/./b",
      "/a/../b",
    ]) {
      expect(isOnSitePath(href), href).toBe(true);
    }
  });

  it("refuse other hosts, before and after dot segments are resolved", () => {
    for (const href of [
      "//evil.test",
      "/\\evil.test",
      "https://evil.test/",
      "javascript:alert(1)",
      "evil",
      "",
      "/a b",
      "/a\tb",
      "/a\u0000b",
      // Dot segments that normalise to "//evil" (a browser would leave the site).
      "/.//evil.test",
      "/..//evil.test",
      "/./..//evil.test",
      "/%2e//evil.test",
      "/" + "a".repeat(512),
    ]) {
      expect(isOnSitePath(href), JSON.stringify(href)).toBe(false);
    }
  });
});
