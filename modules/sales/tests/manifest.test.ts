// The sales manifest (DIRECTRICES 1.2, 1.5): every command and document it declares loads, and
// `register` adds the menu entries, the palette command, the tabs, the actions, the saved-record
// handlers and the preview's side effects — each callback answering without the database where it
// has nothing to do (a created record emits no transition; a change set other than a confirmation
// or an undo gets no stock impact and no lock check).
import { describe, expect, it } from "vitest";

import type { ModuleContext } from "@/core/modules";

import { sales } from "../manifest";

type Callback = (...args: unknown[]) => unknown;

interface Registered {
  readonly slots: { slot: string; options: Record<string, unknown> }[];
  readonly filters: Map<string, Callback[]>;
  readonly handlers: Map<string, Callback>;
}

function fakeContext(): { ctx: ModuleContext; registered: Registered } {
  const registered: Registered = { slots: [], filters: new Map(), handlers: new Map() };
  const ctx = {
    moduleId: "sales",
    addAction: () => undefined,
    addFilter: (name: string, callback: Callback) =>
      registered.filters.set(name, [...(registered.filters.get(name) ?? []), callback]),
    on: (event: string, handler: Callback) => registered.handlers.set(event, handler),
    registerSlot: (slot: string, _component: unknown, options: Record<string, unknown>) =>
      registered.slots.push({ slot, options }),
    getModuleApi: () => {
      throw new Error("not in this test");
    },
    applyFilters: async (_name: string, value: unknown) => value,
    emit: async () => undefined,
  } as unknown as ModuleContext;
  return { ctx, registered };
}

describe("sales manifest", () => {
  it("declares its dependencies and API, and loads every command and document", async () => {
    expect(sales.dependencies).toEqual(["crm", "inventory"]);
    expect(Object.keys(sales.api ?? {})).toEqual([
      "getOrderForInvoice",
      "getDeliveryForInvoice",
      "markInvoiced",
    ]);
    const names = Object.keys(sales.commands ?? {});
    expect(names).toEqual([
      "saveLine",
      "removeLine",
      "searchProducts",
      "markSent",
      "previewConfirm",
      "confirm",
      "cancel",
      "createDelivery",
      "validateDelivery",
      "cancelDelivery",
    ]);
    for (const name of names) {
      const loaded = await sales.commands?.[name]?.();
      expect(typeof loaded?.default.run, name).toBe("function");
    }
    for (const name of ["order", "delivery"]) {
      const loaded = await sales.documents?.[name]?.();
      expect(typeof loaded?.default.render, name).toBe("function");
    }
    expect(sales.webhookEvents).toContain("sales.delivery.validated");
  });

  it("registers its menu, tabs, actions, palette command, handlers and side effects", async () => {
    const { ctx, registered } = fakeContext();
    await sales.register?.(ctx);
    expect(registered.slots.map((entry) => entry.slot)).toEqual([
      "app.menu",
      "app.menu",
      "app.menu",
      "record.sales.order.tabs",
      "record.sales.order.actions",
      "record.crm.contact.tabs",
      "record.sales.order.tabs",
      "record.sales.delivery.tabs",
      "record.sales.delivery.actions",
    ]);
    // "Presupuestos": the orders list filtered to drafts and sent quotations (C11).
    expect(registered.slots[0]?.options.link).toEqual({
      href: "/sales/orders?f%5Bstatus%5D%5Bin%5D=draft&f%5Bstatus%5D%5Bin%5D=sent",
      label: "sales.menu.quotations",
    });
    expect(registered.slots[2]?.options.link).toEqual({
      href: "/sales/deliveries",
      label: "sales.menu.deliveries",
    });

    const [palette] = registered.filters.get("palette.commands") ?? [];
    expect(await palette?.([], {})).toEqual([
      expect.objectContaining({ id: "sales.new-quotation", run: expect.any(Object) }),
    ]);

    const effects = registered.filters.get("changes.preview.side_effects") ?? [];
    expect(effects).toHaveLength(2);
    const none: unknown[] = [];
    for (const effect of effects) {
      expect(await effect(none, { kind: "save", subject: "sales.order", items: [] }, {})).toBe(
        none,
      );
    }

    for (const subject of ["order", "delivery"]) {
      const saved = registered.handlers.get(`record.sales.${subject}.saved`);
      await expect(
        saved?.(
          { subject: `sales.${subject}`, recordId: "x", action: "create", operationId: "y" },
          {},
        ),
      ).resolves.toBeUndefined();
    }
  });
});
