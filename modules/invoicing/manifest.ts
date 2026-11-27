// Module invoicing (Facturación, SPEC; stage 6a): invoices made from a sales order or by hand,
// their lines with totals per tax rate (the sales module's totals, through its public API), and the
// issue — gap-free numbering per series and year from a counter row taken FOR UPDATE, the issue and
// due dates and a snapshot of the customer's tax data, after which the invoice is locked (database,
// record service, undo and a read-only page — DIRECTRICES 9.2, 9.3). Plus the invoice's PDF on the
// core's template, the answer to the sales filter `sales.order.locked_reason` (an invoiced order is
// no longer cancelled), "Create invoice" on the order's page, the menu, a palette command and the
// event `invoicing.invoice.issued`. Depends on sales (and through it crm and inventory), reached
// only through their public APIs, events and filters. The manifest is also read by the proxy
// (record paths), so whatever needs the database or React loads on first use.
import { defineModule } from "@/core/modules";

import { invoicingEvents } from "./hooks";
import en from "./i18n/en.json";
import es from "./i18n/es.json";
import { invoicingModels } from "./models";

const events = () => import("./events");
const locks = () => import("./locks");
const lineCommands = () => import("./commands/lines");
const invoiceCommands = () => import("./commands/invoices");
const documents = () => import("./documents");

export const invoicing = defineModule({
  id: "invoicing",
  name: "invoicing.module.name",
  version: "1.0.0",
  messages: { es, en },
  dependencies: ["sales"],
  models: invoicingModels,
  commands: {
    saveLine: async () => ({ default: (await lineCommands()).saveLineCommand }),
    removeLine: async () => ({ default: (await lineCommands()).removeLineCommand }),
    createFromOrder: async () => ({ default: (await invoiceCommands()).createFromOrderCommand }),
    issue: async () => ({ default: (await invoiceCommands()).issueCommand }),
  },
  documents: {
    invoice: async () => ({ default: (await documents()).invoiceDocument }),
  },
  hooks: [
    "palette.commands",
    "record.invoicing.invoice.saved",
    "sales.order.locked_reason",
    ...invoicingEvents,
  ],
  slots: [
    "app.menu",
    "record.invoicing.invoice.actions",
    "record.invoicing.invoice.tabs",
    "record.sales.order.actions",
  ],
  webhookEvents: [...invoicingEvents],
  permissions: {
    // Issuing gives the invoice its number and makes it final (DIRECTRICES 9.2).
    capabilities: ["invoicing_issue"],
    defaults: { manager: { invoicing_issue: "write" } },
  },
  register(ctx) {
    ctx.on("record.invoicing.invoice.saved", async (saved, context) =>
      (await events()).onInvoiceSaved(saved, context, ctx.emit),
    );
    // An invoiced order is no longer cancelled, nor an operation on it undone.
    ctx.addFilter("sales.order.locked_reason", async (current, target, context) =>
      (await locks()).lockedReasonOfOrder(current, target.orderId, context),
    );

    ctx.registerSlot(
      "app.menu",
      { lazy: async () => ({ default: (await import("lucide-react")).Receipt }) },
      {
        priority: 50,
        permission: { subject: "invoicing.invoice", level: "read" },
        i18nKeys: ["invoicing.menu.invoices"],
        link: { href: "/invoicing/invoices", label: "invoicing.menu.invoices" },
      },
    );
    ctx.addFilter("palette.commands", (commands) => [
      ...commands,
      {
        id: "invoicing.new-invoice",
        group: "actions",
        label: "invoicing.palette.newInvoice",
        permission: { subject: "invoicing.invoice", level: "write" },
        run: { kind: "navigate", href: "/invoicing/invoices/new" },
      },
    ]);

    // The lines editor: the tab next to "Details" (docs/design.md 11.3 "Líneas").
    ctx.registerSlot(
      "record.invoicing.invoice.tabs",
      { lazy: () => import("./ui/lines-tab") },
      {
        priority: 10,
        permission: { subject: "invoicing.invoice_line", level: "read" },
        i18nKeys: ["invoicing.tabs.lines"],
        tab: { id: "lines", label: "invoicing.tabs.lines" },
      },
    );
    // Download PDF and Issue (each checks its rights again).
    ctx.registerSlot(
      "record.invoicing.invoice.actions",
      { lazy: () => import("./ui/invoice-actions") },
      { priority: 10, permission: { subject: "invoicing.invoice", level: "read" } },
    );
    // "Create invoice", or the link to the order's invoice, on the order's page.
    ctx.registerSlot(
      "record.sales.order.actions",
      { lazy: () => import("./ui/order-invoice") },
      { priority: 30, permission: { subject: "invoicing.invoice", level: "read" } },
    );
  },
});
