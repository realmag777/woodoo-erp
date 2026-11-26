// Module sales (Ventas, SPEC): quotations and orders with their lines, totals per tax rate, the
// status flow draft → sent → confirmed → cancelled with stock reserved on confirm and released on
// cancel (inventory's answer to the events). Everything plugs into the core through this manifest
// (DIRECTRICES 1.2, 1.8): the models (list, record and new pages, filters, CSV, palette search,
// timeline and the generated access suite come from them), the lines editor and the status
// actions on the order's page, the "Pedidos" tab on a CRM contact, the menu, a palette command,
// the domain events and the stock impact in the preview of a confirmation. Depends on crm (the
// customer) and inventory (products, stock), reached only through their public APIs and events.
// The manifest is also read by the proxy (record paths), so whatever needs the database or React
// loads on first use.
import { defineModule } from "@/core/modules";

import { salesEvents } from "./hooks";
import en from "./i18n/en.json";
import es from "./i18n/es.json";
import { salesModels } from "./models";

const events = () => import("./events");
const effects = () => import("./effects");
const lineCommands = () => import("./commands/lines");
const statusCommands = () => import("./commands/status");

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
  },
  hooks: [
    "palette.commands",
    "record.sales.order.saved",
    "changes.preview.side_effects",
    ...salesEvents,
  ],
  slots: [
    "app.menu",
    "record.sales.order.actions",
    "record.sales.order.tabs",
    "record.crm.contact.tabs",
  ],
  webhookEvents: [...salesEvents],
  register(ctx) {
    ctx.on("record.sales.order.saved", async (saved, context) =>
      (await events()).onOrderSaved(saved, context, ctx.emit),
    );
    ctx.addFilter("changes.preview.side_effects", async (current, target, context) =>
      (await effects()).confirmEffects(current, target, context, () =>
        ctx.getModuleApi("inventory"),
      ),
    );

    ctx.registerSlot(
      "app.menu",
      { lazy: async () => ({ default: (await import("lucide-react")).ShoppingCart }) },
      {
        priority: 40,
        permission: { subject: "sales.order", level: "read" },
        i18nKeys: ["sales.menu.orders"],
        link: { href: "/sales/orders", label: "sales.menu.orders" },
      },
    );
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
  },
});
