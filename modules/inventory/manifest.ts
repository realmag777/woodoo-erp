// Module inventory (Productos e Inventario, SPEC): categories, products and services, warehouses
// and stock moves. Everything plugs into the core through this manifest (DIRECTRICES 1.2, 1.8):
// the models (list, record and new pages, filters, CSV, palette search, timeline and the generated
// access suite come from them), its own page (low stock), the stock adjustment command, the menu,
// palette commands, the product page's "Stock" tab and "Ajuste de stock" button, the dashboard
// widget, the domain events and the listeners of the sales documents' events, and the public API.
// The manifest is also read by the proxy (record paths), so whatever needs the database or React
// loads on first use.
import { defineModule } from "@/core/modules";

import { inventoryApi } from "./api";
import { inventoryEvents, salesEvents } from "./hooks";
import en from "./i18n/en.json";
import es from "./i18n/es.json";
import { inventoryModels } from "./models";

const events = () => import("./events");
const listeners = () => import("./listeners");
const tabs = () => import("./ui/tabs");
const widgets = () => import("./ui/widgets");
const icon = (
  component: "Package" | "FolderTree" | "ArrowLeftRight" | "TriangleAlert" | "Sheet",
) => ({
  lazy: async () => ({ default: (await import("lucide-react"))[component] }),
});

export const inventory = defineModule({
  id: "inventory",
  name: "inventory.module.name",
  version: "1.0.0",
  messages: { es, en },
  models: inventoryModels,
  pages: [
    {
      path: "/inventory/low-stock",
      title: "inventory.lowStock.title",
      permission: { subject: "inventory.product", level: "read" },
      component: () => import("./ui/low-stock-page"),
    },
    {
      // The page checks write on products too (and the refused state without it).
      path: "/inventory/bulk-editor",
      title: "inventory.bulk.title",
      permission: { subject: "bulk", level: "write" },
      component: () => import("./ui/bulk-editor-page"),
    },
    {
      // The page checks read on products too.
      path: "/inventory/bulk-editor/history",
      title: "inventory.bulk.historyTitle",
      permission: { subject: "bulk", level: "write" },
      component: () => import("./ui/bulk-history-page"),
    },
  ],
  commands: {
    adjustStock: () => import("./commands/adjust-stock"),
  },
  // A tool for an AI through MCP (it previews; the common apply commits).
  mcpTools: ["inventory_stock_adjust"],
  hooks: [
    "mcp.tools",
    "palette.commands",
    "record.inventory.stock_move.saved",
    "changes.preview.side_effects",
    ...inventoryEvents,
    ...salesEvents,
  ],
  slots: [
    "app.menu",
    "dashboard.widgets",
    "record.inventory.product.tabs",
    "record.inventory.product.actions",
    "list.inventory.stock_move.columns",
  ],
  webhookEvents: [...inventoryEvents],
  api: inventoryApi,
  register(ctx) {
    ctx.addFilter("mcp.tools", async (tools) => [
      ...tools,
      ...(await import("./mcp")).inventoryMcpTools,
    ]);
    // An undo of stock moves says what it does to the stock ("Stock de …: 50 → 9 ud").
    ctx.addFilter("changes.preview.side_effects", async (current, target, context) =>
      (await import("./effects")).undoStockEffects(current, target, context),
    );
    ctx.on("record.inventory.stock_move.saved", async (saved, context) =>
      (await events()).onStockMoveSaved(saved, context, ctx.emit),
    );
    // The sales documents' events (declared in hooks.ts; they fire once sales exists).
    ctx.on("sales.order.confirmed", async (event, context) =>
      (await listeners()).onOrderConfirmed(event, context),
    );
    ctx.on("sales.order.cancelled", async (event, context) =>
      (await listeners()).onOrderCancelled(event, context),
    );
    ctx.on("sales.delivery.validated", async (event, context) =>
      (await listeners()).onDeliveryValidated(event, context),
    );

    const menu = [
      {
        href: "/inventory/products",
        label: "inventory.menu.products",
        subject: "inventory.product",
        icon: "Package",
      },
      {
        href: "/inventory/categories",
        label: "inventory.menu.categories",
        subject: "inventory.category",
        icon: "FolderTree",
      },
      {
        href: "/inventory/moves",
        label: "inventory.menu.moves",
        subject: "inventory.stock_move",
        icon: "ArrowLeftRight",
      },
      {
        href: "/inventory/low-stock",
        label: "inventory.menu.lowStock",
        subject: "inventory.product",
        icon: "TriangleAlert",
      },
    ] as const;
    // The bulk editor: for people with the `bulk` capability (the page also asks write on
    // products).
    ctx.registerSlot("app.menu", icon("Sheet"), {
      priority: 34,
      permission: { subject: "bulk", level: "write" },
      i18nKeys: ["inventory.menu.bulkEditor"],
      link: { href: "/inventory/bulk-editor", label: "inventory.menu.bulkEditor" },
    });
    menu.forEach((item, index) =>
      ctx.registerSlot("app.menu", icon(item.icon), {
        priority: 30 + index,
        permission: { subject: item.subject, level: "read" },
        i18nKeys: [item.label],
        link: { href: item.href, label: item.label },
      }),
    );

    ctx.registerSlot(
      "dashboard.widgets",
      { lazy: async () => ({ default: (await widgets()).LowStockWidget }) },
      { priority: 30, permission: { subject: "inventory.product", level: "read" }, span: 6 },
    );

    ctx.addFilter("palette.commands", (commands) => [
      ...commands,
      {
        id: "inventory.new-product",
        group: "actions",
        label: "inventory.palette.newProduct",
        permission: { subject: "inventory.product", level: "write" },
        run: { kind: "navigate", href: "/inventory/products/new" },
      },
      {
        id: "inventory.bulk-editor",
        group: "navigation",
        label: "inventory.menu.bulkEditor",
        permission: { subject: "bulk", level: "write" },
        run: { kind: "navigate", href: "/inventory/bulk-editor" },
      },
      {
        id: "inventory.new-category",
        group: "actions",
        label: "inventory.palette.newCategory",
        permission: { subject: "inventory.category", level: "write" },
        run: { kind: "navigate", href: "/inventory/categories/new" },
      },
    ]);

    ctx.registerSlot(
      "record.inventory.product.tabs",
      { lazy: async () => ({ default: (await tabs()).ProductStockTab }) },
      {
        priority: 10,
        permission: { subject: "inventory.stock_move", level: "read" },
        i18nKeys: ["inventory.tabs.stock"],
        tab: { id: "stock", label: "inventory.tabs.stock" },
      },
    );
    // Adjusting stock writes a stock move: only with write on stock moves (warehouse, manager,
    // admin); the command and the database check it again.
    ctx.registerSlot(
      "record.inventory.product.actions",
      { lazy: () => import("./ui/adjust-slot") },
      { priority: 10, permission: { subject: "inventory.stock_move", level: "write" } },
    );
    // "Deshacer" next to a manual adjustment on the moves list and the Stock tab (round 2, P02);
    // shown only when the person may undo it (changes.mayUndo).
    ctx.registerSlot(
      "list.inventory.stock_move.columns",
      { lazy: () => import("./ui/move-undo") },
      {
        priority: 10,
        permission: { subject: "inventory.stock_move", level: "write" },
        i18nKeys: ["inventory.move.undo", "inventory.move.undoTitle"],
      },
    );
  },
});
