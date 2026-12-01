// Module sales (Ventas, SPEC): quotations and orders with their lines, totals per tax rate, the
// status flow draft → sent → confirmed → (partially) delivered or cancelled with stock reserved on
// confirm, released on cancel and taken out by delivery notes (inventory's answer to the events),
// and the PDFs of quotations, orders and delivery notes. Everything plugs into the core through this manifest
// (DIRECTRICES 1.2, 1.8): the models (list, record and new pages, filters, CSV, palette search,
// timeline and the generated access suite come from them), the lines editor and the status
// actions on the order's page, the "Pedidos" tab on a CRM contact, the menu, a palette command,
// the domain events, the stock impact in the preview of a confirmation, the refusal of an undo of a
// locked order (filter `sales.order.locked_reason`, answered by invoicing) and the public API. Depends on crm (the
// customer) and inventory (products, stock), reached only through their public APIs and events.
// The manifest is also read by the proxy (record paths), so whatever needs the database or React
// loads on first use.
import { defineModule } from "@/core/modules";

import { salesApi } from "./api";
import { salesEvents } from "./hooks";
import en from "./i18n/en.json";
import es from "./i18n/es.json";
import { salesModels } from "./models";

/** The orders list filtered to drafts and sent quotations. */
const QUOTATIONS_HREF = "/sales/orders?f%5Bstatus%5D%5Bin%5D=draft&f%5Bstatus%5D%5Bin%5D=sent";

const events = () => import("./events");
const effects = () => import("./effects");
const lineCommands = () => import("./commands/lines");
const statusCommands = () => import("./commands/status");
const deliveryCommands = () => import("./commands/deliveries");
const documents = () => import("./documents");
const mcp = () => import("./mcp");
const deliveryTabs = () => import("./ui/delivery-tabs");
const icon = (component: "FileText" | "ShoppingCart" | "Truck") => ({
  lazy: async () => ({ default: (await import("lucide-react"))[component] }),
});

export const sales = defineModule({
  id: "sales",
  name: "sales.module.name",
  version: "1.0.0",
  messages: { es, en },
  dependencies: ["crm", "inventory"],
  models: salesModels,
  commands: {
    saveLine: async () => ({ default: (await lineCommands()).saveLineCommand }),
    removeLine: async () => ({ default: (await lineCommands()).removeLineCommand }),
    searchProducts: async () => ({ default: (await lineCommands()).searchProductsCommand }),
    markSent: async () => ({ default: (await statusCommands()).markSentCommand }),
    previewConfirm: async () => ({ default: (await statusCommands()).previewConfirmCommand }),
    confirm: async () => ({ default: (await statusCommands()).confirmCommand }),
    cancel: async () => ({ default: (await statusCommands()).cancelCommand }),
    createDelivery: async () => ({ default: (await deliveryCommands()).createDeliveryCommand }),
    validateDelivery: async () => ({
      default: (await deliveryCommands()).validateDeliveryCommand,
    }),
    cancelDelivery: async () => ({ default: (await deliveryCommands()).cancelDeliveryCommand }),
  },
  documents: {
    order: async () => ({ default: (await documents()).orderDocument }),
    delivery: async () => ({ default: (await documents()).deliveryDocument }),
  },
  // Tools for an AI through MCP (each previews; the common apply commits).
  mcpTools: ["sales_quotation_create", "sales_order_confirm", "sales_order_cancel"],
  hooks: [
    "mcp.tools",
    "palette.commands",
    "record.sales.order.saved",
    "record.sales.delivery.saved",
    "changes.preview.side_effects",
    "sales.order.locked_reason",
    "sales.order.invoiced_quantities",
    ...salesEvents,
  ],
  slots: [
    "app.menu",
    "record.sales.order.actions",
    "record.sales.order.tabs",
    "record.sales.delivery.actions",
    "record.sales.delivery.tabs",
    "record.crm.contact.tabs",
  ],
  webhookEvents: [...salesEvents],
  api: salesApi,
  register(ctx) {
    ctx.addFilter("mcp.tools", async (tools) => [...tools, ...(await mcp()).salesMcpTools]);
    ctx.on("record.sales.order.saved", async (saved, context) =>
      (await events()).onOrderSaved(saved, context, ctx.emit),
    );
    ctx.on("record.sales.delivery.saved", async (saved, context) =>
      (await events()).onDeliverySaved(saved, context, ctx.emit),
    );
    // An undo of a locked order (an invoice exists) is refused at its preview.
    ctx.addFilter("changes.preview.side_effects", async (current, target, context) =>
      (await effects()).undoLockEffects(current, target, context, (orderId, open) =>
        ctx.applyFilters("sales.order.locked_reason", null, { orderId }, open),
      ),
    );
    ctx.addFilter("changes.preview.side_effects", async (current, target, context) =>
      (await effects()).confirmEffects(current, target, context, () =>
        ctx.getModuleApi("inventory"),
      ),
    );

    // Quotations are orders not yet confirmed: the orders list filtered to them (C11).
    ctx.registerSlot("app.menu", icon("FileText"), {
      priority: 39,
      permission: { subject: "sales.order", level: "read" },
      i18nKeys: ["sales.menu.quotations"],
      link: { href: QUOTATIONS_HREF, label: "sales.menu.quotations" },
    });
    ctx.registerSlot("app.menu", icon("ShoppingCart"), {
      priority: 40,
      permission: { subject: "sales.order", level: "read" },
      i18nKeys: ["sales.menu.orders"],
      link: { href: "/sales/orders", label: "sales.menu.orders" },
    });
    ctx.registerSlot("app.menu", icon("Truck"), {
      priority: 41,
      permission: { subject: "sales.delivery", level: "read" },
      i18nKeys: ["sales.menu.deliveries"],
      link: { href: "/sales/deliveries", label: "sales.menu.deliveries" },
    });
    ctx.addFilter("palette.commands", (commands) => [
      ...commands,
      {
        id: "sales.new-quotation",
        group: "actions",
        label: "sales.palette.newQuotation",
        permission: { subject: "sales.order", level: "write" },
        run: { kind: "navigate", href: "/sales/orders/new" },
      },
    ]);

    // The lines editor: the tab next to "Details" (docs/design.md 11.3 "Líneas").
    ctx.registerSlot(
      "record.sales.order.tabs",
      { lazy: () => import("./ui/lines-tab") },
      {
        priority: 10,
        permission: { subject: "sales.order_line", level: "read" },
        i18nKeys: ["sales.tabs.lines"],
        tab: { id: "lines", label: "sales.tabs.lines" },
      },
    );
    // The status bar and its actions (Mark as sent, Confirm, Cancel); each checks write again.
    ctx.registerSlot(
      "record.sales.order.actions",
      { lazy: () => import("./ui/order-actions") },
      { priority: 10, permission: { subject: "sales.order", level: "read" } },
    );
    // A customer's orders on the CRM contact's page.
    ctx.registerSlot(
      "record.crm.contact.tabs",
      { lazy: () => import("./ui/customer-tab") },
      {
        priority: 30,
        permission: { subject: "sales.order", level: "read" },
        i18nKeys: ["sales.tabs.orders"],
        tab: { id: "orders", label: "sales.tabs.orders" },
      },
    );
    // An order's delivery notes, after its lines.
    ctx.registerSlot(
      "record.sales.order.tabs",
      { lazy: async () => ({ default: (await deliveryTabs()).OrderDeliveriesTab }) },
      {
        priority: 20,
        permission: { subject: "sales.delivery", level: "read" },
        i18nKeys: ["sales.tabs.deliveries"],
        tab: { id: "deliveries", label: "sales.tabs.deliveries" },
      },
    );
    // A delivery note's lines and actions (Download PDF, Validate, Cancel).
    ctx.registerSlot(
      "record.sales.delivery.tabs",
      { lazy: async () => ({ default: (await deliveryTabs()).DeliveryLinesTab }) },
      {
        priority: 10,
        permission: { subject: "sales.delivery_line", level: "read" },
        i18nKeys: ["sales.tabs.lines"],
        tab: { id: "lines", label: "sales.tabs.lines" },
      },
    );
    ctx.registerSlot(
      "record.sales.delivery.actions",
      { lazy: () => import("./ui/delivery-actions") },
      { priority: 10, permission: { subject: "sales.delivery", level: "read" } },
    );
  },
});
