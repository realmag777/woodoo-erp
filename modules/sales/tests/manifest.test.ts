// The sales manifest (DIRECTRICES 1.2, 1.5): every command it declares loads, and `register`
// adds the menu entry, the palette command, the tabs, the status actions, the saved-order handler
// and the preview's side effects — each callback answering without the database where it has
// nothing to do (a created order emits no transition; a change set other than a confirmation gets
// no stock impact).
import { describe, expect, it } from "vitest";

import type { ModuleContext } from "@/core/modules";

import { sales } from "../manifest";

interface Registered {
  readonly slots: { slot: string; options: Record<string, unknown> }[];
  readonly filters: Map<string, (...args: unknown[]) => unknown>;
  readonly handlers: Map<string, (...args: unknown[]) => unknown>;
}

function fakeContext(): { ctx: ModuleContext; registered: Registered } {
  const registered: Registered = { slots: [], filters: new Map(), handlers: new Map() };
  const ctx = {
    moduleId: "sales",
    addAction: () => undefined,
    addFilter: (name: string, callback: (...args: unknown[]) => unknown) =>
      registered.filters.set(name, callback),
    on: (event: string, handler: (...args: unknown[]) => unknown) =>
      registered.handlers.set(event, handler),
    registerSlot: (slot: string, _component: unknown, options: Record<string, unknown>) =>
      registered.slots.push({ slot, options }),
    getModuleApi: () => {
      throw new Error("not in this test");
    },
    emit: async () => undefined,
  } as unknown as ModuleContext;
  return { ctx, registered };
}

describe("sales manifest", () => {
  it("declares its dependencies and loads every command", async () => {
    expect(sales.dependencies).toEqual(["crm", "inventory"]);
    const names = Object.keys(sales.commands ?? {});
    expect(names).toEqual([
      "saveLine",
      "removeLine",
      "searchProducts",
      "markSent",
      "previewConfirm",
      "confirm",
      "cancel",
    ]);
    for (const name of names) {
      const loaded = await sales.commands?.[name]?.();
      expect(typeof loaded?.default.run, name).toBe("function");
    }
  });

  it("registers its menu, tabs, actions, palette command, handler and side effects", async () => {
    const { ctx, registered } = fakeContext();
    await sales.register?.(ctx);
    expect(registered.slots.map((entry) => entry.slot)).toEqual([
      "app.menu",
      "record.sales.order.tabs",
      "record.sales.order.actions",
      "record.crm.contact.tabs",
    ]);
    expect(registered.slots[0]?.options.link).toEqual({
      href: "/sales/orders",
      label: "sales.menu.orders",
    });

    const palette = registered.filters.get("palette.commands");
    expect(await palette?.([], {})).toEqual([
      expect.objectContaining({ id: "sales.new-quotation", run: expect.any(Object) }),
    ]);

    const effects = registered.filters.get("changes.preview.side_effects");
    const none: unknown[] = [];
    expect(await effects?.(none, { kind: "save", subject: "sales.order", items: [] }, {})).toBe(
      none,
    );

    const saved = registered.handlers.get("record.sales.order.saved");
    await expect(
      saved?.({ subject: "sales.order", recordId: "x", action: "create", operationId: "y" }, {}),
    ).resolves.toBeUndefined();
  });
});
