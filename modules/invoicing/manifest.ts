// Module invoicing (Facturación, SPEC; stage 6a): invoices made from a sales order or by hand,
// their lines with totals per tax rate (the sales module's totals, through its public API), and the
// issue — gap-free numbering per series and year from a counter row taken FOR UPDATE, the issue and
// due dates and a snapshot of the customer's tax data, after which the invoice is locked (database,
// record service, undo and a read-only page — DIRECTRICES 9.2, 9.3). Plus the invoice's PDF on the
// core's template, the answer to the sales filter `sales.order.locked_reason` (an invoiced order is
// no longer cancelled), "Create invoice" on the order's page, the menu, a palette command and the
// event `invoicing.invoice.issued`. Stage 6b: payments (`invoicing.invoice.paid`), the computed
// paid / overdue state, rectifying invoices, the dashboard widgets and the customer's "Facturas" tab. Depends on sales (and through it crm and inventory), reached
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
const paymentCommands = () => import("./commands/payments");
const documents = () => import("./documents");
const widgets = () => import("./ui/widgets");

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
    registerPayment: async () => ({ default: (await paymentCommands()).registerPaymentCommand }),
    createRectifying: async () => ({
      default: (await paymentCommands()).createRectifyingCommand,
    }),
  },
  documents: {
    invoice: async () => ({ default: (await documents()).invoiceDocument }),
  },
  // Tools for an AI through MCP (each previews; the common apply commits).
  mcpTools: ["invoicing_invoice_from_order", "invoicing_payment_register"],
  hooks: [
    "mcp.tools",
    "palette.commands",
    "record.invoicing.invoice.saved",
    "record.invoicing.payment.saved",
    "sales.order.locked_reason",
    "sales.order.invoiced_quantities",
    ...invoicingEvents,
  ],
  slots: [
    "app.menu",
    "record.invoicing.invoice.actions",
    "record.invoicing.invoice.tabs",
    "record.sales.order.actions",
    "record.crm.contact.tabs",
    "dashboard.widgets",
  ],
  webhookEvents: [...invoicingEvents],
  permissions: {
    // Issuing gives the invoice its number and makes it final (DIRECTRICES 9.2).
    capabilities: ["invoicing_issue"],
    defaults: { manager: { invoicing_issue: "write" } },
  },
  register(ctx) {
    ctx.addFilter("mcp.tools", async (tools) => [
      ...tools,
      ...(await import("./mcp")).invoicingMcpTools,
    ]);
    ctx.on("record.invoicing.invoice.saved", async (saved, context) =>
      (await events()).onInvoiceSaved(saved, context, ctx.emit),
    );
    ctx.on("record.invoicing.payment.saved", async (saved, context) =>
      (await events()).onPaymentSaved(saved, context, ctx.emit),
    );
    // An invoiced order is no longer cancelled, nor an operation on it undone.
    ctx.addFilter("sales.order.locked_reason", async (current, target, context) =>
      (await locks()).lockedReasonOfOrder(current, target.orderId, context),
    );
    // How much of each order line is invoiced, for the order's lines tab (round 1, J01).
    ctx.addFilter("sales.order.invoiced_quantities", async (current, target, context) =>
      (await locks()).invoicedQuantitiesOfOrder(current, target.orderId, context),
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
    // Its payments, after the lines.
    ctx.registerSlot(
      "record.invoicing.invoice.tabs",
      { lazy: () => import("./ui/payments-tab") },
      {
        priority: 20,
        permission: { subject: "invoicing.payment", level: "read" },
        i18nKeys: ["invoicing.tabs.payments"],
        tab: { id: "payments", label: "invoicing.tabs.payments" },
      },
    );
    // A customer's invoices on the CRM contact's page.
    ctx.registerSlot(
      "record.crm.contact.tabs",
      { lazy: () => import("./ui/customer-tab") },
      {
        priority: 40,
        permission: { subject: "invoicing.invoice", level: "read" },
        i18nKeys: ["invoicing.tabs.invoices"],
        tab: { id: "invoices", label: "invoicing.tabs.invoices" },
      },
    );
    // What was invoiced this month, then what is still to be collected (overdue in danger): the
    // KPIs lead the dashboard (priorities 10–12, the crm's open deals right after them).
    ctx.registerSlot(
      "dashboard.widgets",
      { lazy: async () => ({ default: (await widgets()).ReceivablesWidget }) },
      { priority: 11, permission: { subject: "invoicing.invoice", level: "read" }, span: 3 },
    );
    ctx.registerSlot(
      "dashboard.widgets",
      { lazy: async () => ({ default: (await widgets()).MonthRevenueWidget }) },
      { priority: 10, permission: { subject: "invoicing.invoice", level: "read" }, span: 3 },
    );
    // Download PDF, Issue, Register payment, Rectify (each checks its rights again).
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
