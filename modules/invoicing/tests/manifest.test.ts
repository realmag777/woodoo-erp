// The invoicing manifest (DIRECTRICES 1.2, 1.5): every command and document it declares loads;
// `register` adds the menu entry, the palette command, the tab and the actions (its own and the one
// on the sales order), the saved-invoice handler and the answer to `sales.order.locked_reason` —
// each callback answering without the database where it has nothing to do. Plus the status rules
// and the undo strategy, which need no database either.
import { describe, expect, it } from "vitest";

import type { ModuleContext } from "@/core/modules";

import { invoiceLockedReason, isDraft, isInvoiceStatus } from "../lib/status";
import { invoicing } from "../manifest";
import { invoiceModel, invoiceUndoStrategy } from "../models";

type Callback = (...args: unknown[]) => unknown;

interface Registered {
  readonly slots: { slot: string; options: Record<string, unknown> }[];
  readonly filters: Map<string, Callback[]>;
  readonly handlers: Map<string, Callback>;
}

function fakeContext(): { ctx: ModuleContext; registered: Registered } {
  const registered: Registered = { slots: [], filters: new Map(), handlers: new Map() };
  const ctx = {
    moduleId: "invoicing",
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

describe("invoicing manifest", () => {
  it("depends on sales, declares the issue capability, and loads its commands and PDF", async () => {
    expect(invoicing.dependencies).toEqual(["sales"]);
    expect(invoicing.permissions).toEqual({
      capabilities: ["invoicing_issue"],
      defaults: { manager: { invoicing_issue: "write" } },
    });
    const names = Object.keys(invoicing.commands ?? {});
    expect(names).toEqual(["saveLine", "removeLine", "createFromOrder", "issue"]);
    for (const name of names) {
      const loaded = await invoicing.commands?.[name]?.();
      expect(typeof loaded?.default.run, name).toBe("function");
    }
    const pdf = await invoicing.documents?.invoice?.();
    expect(typeof pdf?.default.render).toBe("function");
    expect(invoicing.webhookEvents).toEqual(["invoicing.invoice.issued"]);
  });

  it("registers its menu, tab, actions, palette command, handler and the order lock", async () => {
    const { ctx, registered } = fakeContext();
    await invoicing.register?.(ctx);
    expect(registered.slots.map((entry) => entry.slot)).toEqual([
      "app.menu",
      "record.invoicing.invoice.tabs",
      "record.invoicing.invoice.actions",
      "record.sales.order.actions",
    ]);
    expect(registered.slots[0]?.options.link).toEqual({
      href: "/invoicing/invoices",
      label: "invoicing.menu.invoices",
    });

    const [palette] = registered.filters.get("palette.commands") ?? [];
    expect(await palette?.([], {})).toEqual([
      expect.objectContaining({ id: "invoicing.new-invoice", run: expect.any(Object) }),
    ]);

    // A lock another listener already gave stays; without a transaction there is nothing to ask.
    const [lock] = registered.filters.get("sales.order.locked_reason") ?? [];
    expect(await lock?.("sales.other", { orderId: "x" }, {})).toBe("sales.other");
    expect(await lock?.(null, { orderId: "not-a-uuid" }, {})).toBeNull();

    const saved = registered.handlers.get("record.invoicing.invoice.saved");
    await expect(
      saved?.(
        { subject: "invoicing.invoice", recordId: "x", action: "create", operationId: "y" },
        {},
      ),
    ).resolves.toBeUndefined();
  });
});

describe("invoice status rules", () => {
  it("locks everything but a draft", () => {
    expect(invoiceLockedReason("draft")).toBeNull();
    for (const status of ["issued", "paid", "cancelled", undefined]) {
      expect(invoiceLockedReason(status)).toBe("invoicing.locks.issued");
    }
    expect(isDraft("draft")).toBe(true);
    expect(isDraft("issued")).toBe(false);
    expect(isInvoiceStatus("paid")).toBe(true);
    expect(isInvoiceStatus("overdue")).toBe(false);
  });

  it("never undoes an issue, and restores what a draft had", () => {
    const record = { values: { status: "issued" } };
    expect(invoiceUndoStrategy(record, { status: "draft" }, { status: "issued" })).toEqual({
      refuse: "invoicing.undo.issued",
    });
    expect(invoiceUndoStrategy(record, { notes: null }, { notes: "x" })).toBe("restore");
    expect(
      invoiceModel.lockedReason?.({ id: "x", values: { status: "issued" }, deleted: false }),
    ).toBe("invoicing.locks.issued");
  });
});
