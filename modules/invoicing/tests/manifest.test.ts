// The invoicing manifest (DIRECTRICES 1.2, 1.5): every command and document it declares loads;
// `register` adds the menu entry, the palette command, the tab and the actions (its own and the one
// on the sales order), the saved-invoice handler and the answer to `sales.order.locked_reason` —
// each callback answering without the database where it has nothing to do. Plus the status rules
// and the undo strategy, which need no database either.
import { describe, expect, it } from "vitest";

import type { ModuleContext } from "@/core/modules";

import { rectifyingAmounts, signedAmounts } from "../lib/amounts";
import {
  invoiceLockedReason,
  isDraft,
  isInvoiceState,
  isInvoiceStatus,
  isPaymentMethod,
  rectifiable,
  takesPayments,
  takesRefund,
} from "../lib/status";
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
    expect(names).toEqual([
      "saveLine",
      "removeLine",
      "createFromOrder",
      "issue",
      "registerPayment",
      "createRectifying",
    ]);
    for (const name of names) {
      const loaded = await invoicing.commands?.[name]?.();
      expect(typeof loaded?.default.run, name).toBe("function");
    }
    const pdf = await invoicing.documents?.invoice?.();
    expect(typeof pdf?.default.render).toBe("function");
    expect(invoicing.webhookEvents).toEqual(["invoicing.invoice.issued", "invoicing.invoice.paid"]);
  });

  it("registers its menu, tab, actions, palette command, handler and the order lock", async () => {
    const { ctx, registered } = fakeContext();
    await invoicing.register?.(ctx);
    expect(registered.slots.map((entry) => entry.slot)).toEqual([
      "app.menu",
      "record.invoicing.invoice.tabs",
      "record.invoicing.invoice.tabs",
      "record.crm.contact.tabs",
      "dashboard.widgets",
      "dashboard.widgets",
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
    // What is invoiced of an order's lines: another answer stays; nothing to ask without one.
    const [invoiced] = registered.filters.get("sales.order.invoiced_quantities") ?? [];
    expect(await invoiced?.({ a: 1 }, { orderId: "x" }, {})).toEqual({ a: 1 });
    expect(await invoiced?.(null, { orderId: "x" }, {})).toBeNull();

    for (const subject of ["invoice", "payment"]) {
      const saved = registered.handlers.get(`record.invoicing.${subject}.saved`);
      await expect(
        saved?.(
          { subject: `invoicing.${subject}`, recordId: "x", action: "update", operationId: "y" },
          {},
        ),
      ).resolves.toBeUndefined();
    }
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
    expect(isInvoiceStatus("cancelled")).toBe(true);
    expect(isInvoiceStatus("paid")).toBe(false);
    expect(isInvoiceState("overdue")).toBe(true);
    expect(isInvoiceState("lost")).toBe(false);
    expect(isPaymentMethod("direct_debit")).toBe(true);
    expect(isPaymentMethod("cheque")).toBe(false);
    expect(isInvoiceState("partly_paid")).toBe(true);
    expect(isInvoiceState("refund_due")).toBe(true);
    const issued = {
      status: "issued",
      kind: "normal",
      amountDue: 100,
      amountRefund: 0,
      rectifiedBy: [] as { draft: boolean }[],
    };
    expect(takesPayments(issued)).toBe(true);
    expect(takesPayments({ ...issued, amountDue: 0 })).toBe(false);
    expect(takesPayments({ ...issued, kind: "rectifying" })).toBe(false);
    // A refund: what a rectifying invoice gave back on a paid invoice, issued or cancelled.
    expect(takesRefund(issued)).toBe(false);
    expect(takesRefund({ ...issued, amountRefund: 1_809 })).toBe(true);
    expect(takesRefund({ ...issued, status: "cancelled", amountRefund: 1_809 })).toBe(true);
    expect(takesRefund({ ...issued, status: "draft", amountRefund: 1_809 })).toBe(false);
    expect(takesRefund({ ...issued, kind: "rectifying", amountRefund: 1_809 })).toBe(false);
    // Another rectifying invoice after an issued one; not while one is a draft.
    expect(rectifiable(issued)).toBe(true);
    expect(rectifiable({ ...issued, rectifiedBy: [{ draft: false }] })).toBe(true);
    expect(rectifiable({ ...issued, rectifiedBy: [{ draft: false }, { draft: true }] })).toBe(
      false,
    );
    expect(rectifiable({ ...issued, status: "cancelled" })).toBe(false);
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

describe("rectifying line amounts", () => {
  const figures = { quantity: -1_000, unitPrice: 1_665, discount: 0, rateBp: 2100 };
  const source = {
    unitPrice: 1_665,
    discount: 0,
    rateBp: 2100,
    remainder: { quantity: 1_000, net: 1_664, tax: 349 },
  };

  it("takes exactly what is left of the original line when it takes the last of it", () => {
    expect(rectifyingAmounts(figures, source)).toEqual({ net: -1_664, tax: -349 });
    const empty = { ...source, remainder: { quantity: 1_000, net: 0, tax: 0 } };
    const zero = rectifyingAmounts(figures, empty);
    expect(zero).toEqual({ net: 0, tax: 0 });
    expect(Object.is(zero.net, 0)).toBe(true);
  });

  it("computes its own amounts otherwise", () => {
    const own = signedAmounts(figures);
    expect(rectifyingAmounts(figures, null)).toEqual(own);
    const more = { ...source, remainder: { ...source.remainder, quantity: 2_000 } };
    expect(rectifyingAmounts(figures, more)).toEqual(own);
    expect(rectifyingAmounts({ ...figures, unitPrice: 1_000 }, source)).toEqual(
      signedAmounts({ ...figures, unitPrice: 1_000 }),
    );
  });
});

describe("signed line amounts", () => {
  it("negates the positive line exactly, so a full rectification adds up to zero", () => {
    const figures = { quantity: 2_500, unitPrice: 1_190, discount: 1_000, rateBp: 2100 };
    const positive = signedAmounts(figures);
    expect(positive).toEqual({ net: 2_678, tax: 562 });
    expect(signedAmounts({ ...figures, quantity: -2_500 })).toEqual({ net: -2_678, tax: -562 });
    // No negative zero.
    expect(Object.is(signedAmounts({ ...figures, quantity: -1_000, unitPrice: 0 }).net, 0)).toBe(
      true,
    );
  });
});
