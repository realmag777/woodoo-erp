// Layout and smoke pass of the main screens on the phone (360 px) and tablet (800 px) projects
// (process rule R9, docs/reviews/2026-11-26-process-audit.md): each screen loads with its heading,
// its main actions are visible, the page does not scroll sideways, and the drawer opens from it.
// The drawer's navigation is followed once per area. Full flows run on the desktop project; the
// flows that exist only on narrow or touch screens keep their own tests, tagged @mobile/@tablet.
// Reads only: nothing is created or changed.
import { expect, test, type Locator, type Page } from "@playwright/test";

import es from "../messages/es.json";
import crmEs from "../modules/crm/i18n/es.json";
import invEs from "../modules/inventory/i18n/es.json";
import billEs from "../modules/invoicing/i18n/es.json";
import salesEs from "../modules/sales/i18n/es.json";

import { closeHelpers, demoUser, signIn } from "./helpers/auth";
import { seeded } from "./helpers/crm";
import { seededProducts } from "./helpers/inventory";
import { seededInvoices } from "./helpers/invoicing";
import { seededDeliveries, seededOrders } from "./helpers/sales";

const sh = es.shell;
const v = es.views;
const s = es.settings.sections;
const admin = demoUser("admin");
const seededCompany = "Construcciones Levante S.L.";

interface Screen {
  readonly name: string;
  readonly path: string;
  readonly heading: string | RegExp;
  /** The screen's main actions, which must be visible at this width. */
  readonly actions?: (page: Page) => Locator[];
}

const isPhone = (page: Page) => (page.viewportSize()?.width ?? 1280) < 768;
const fill = (text: string, values: Record<string, string>) =>
  Object.entries(values).reduce((out, [name, value]) => out.replace(`{${name}}`, value), text);

const link = (page: Page, name: string) =>
  page.getByRole("main").getByRole("link", { name, exact: true }).filter({ visible: true });
const button = (page: Page, name: string) =>
  page.getByRole("main").getByRole("button", { name, exact: true }).filter({ visible: true });
const search = (page: Page) => page.getByRole("searchbox", { name: v.list.searchLabel });
/** A generic list: its search and its "New". */
const listActions = (page: Page) => [search(page), link(page, v.list.new)];
const save = (page: Page) => [button(page, v.form.save)];

async function noHorizontalScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

/** Opens the drawer from the top bar (below 1024 px) and returns its navigation. */
async function openDrawer(page: Page) {
  await page.getByRole("button", { name: sh.nav.open }).click();
  const drawer = page.getByRole("dialog", { name: sh.nav.title });
  await expect(drawer).toBeVisible();
  return { drawer, nav: drawer.getByRole("navigation", { name: sh.nav.label }) };
}

/** The screen loads, shows its actions, fits the width, and its drawer opens and closes. */
async function checkScreen(page: Page, screen: Screen): Promise<void> {
  await test.step(screen.name, async () => {
    await page.goto(screen.path);
    await expect(page.getByRole("heading", { level: 1, name: screen.heading })).toBeVisible();
    for (const action of screen.actions?.(page) ?? []) await expect(action.first()).toBeVisible();
    await noHorizontalScroll(page);
    const { drawer } = await openDrawer(page);
    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden();
  });
}

/** From the drawer, a menu link leads to its page and the drawer closes. */
async function navigateByDrawer(page: Page, label: string, heading: string): Promise<void> {
  await test.step(`drawer → ${label}`, async () => {
    const { drawer, nav } = await openDrawer(page);
    await nav.getByRole("link", { name: label, exact: true }).click();
    await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
    await expect(drawer).toBeHidden();
    await noHorizontalScroll(page);
  });
}

const crmScreens: Screen[] = [
  { name: "contacts", path: "/crm/contacts", heading: crmEs.contact.plural, actions: listActions },
  {
    name: "a contact",
    path: `/crm/contacts/${seeded.company}`,
    heading: seededCompany,
    actions: save,
  },
  {
    name: "a new contact",
    path: "/crm/contacts/new",
    heading: fill(v.create.title, { model: crmEs.contact.singular }),
    actions: save,
  },
  { name: "deals", path: "/crm/deals", heading: crmEs.deal.plural, actions: listActions },
  {
    name: "activities",
    path: "/crm/activities",
    heading: crmEs.activity.plural,
    actions: listActions,
  },
  {
    name: "pipeline",
    path: "/crm/pipeline",
    heading: crmEs.pipeline.title,
    actions: (page) => [link(page, crmEs.pipeline.newDeal), link(page, crmEs.pipeline.list)],
  },
  {
    name: "my activities",
    path: "/crm/activities/mine",
    heading: crmEs.mine.title,
    actions: (page) => [link(page, crmEs.mine.new)],
  },
];

const inventoryScreens: Screen[] = [
  {
    name: "products",
    path: "/inventory/products",
    heading: invEs.product.plural,
    actions: listActions,
  },
  {
    name: "a product",
    path: `/inventory/products/${seededProducts.hammer.id}`,
    heading: seededProducts.hammer.name,
    actions: save,
  },
  {
    name: "a new product",
    path: "/inventory/products/new",
    heading: fill(v.create.title, { model: invEs.product.singular }),
    actions: save,
  },
  {
    name: "categories",
    path: "/inventory/categories",
    heading: invEs.category.plural,
    actions: listActions,
  },
  {
    name: "stock moves",
    path: "/inventory/moves",
    heading: invEs.move.plural,
    actions: (page) => [search(page)],
  },
  { name: "low stock", path: "/inventory/low-stock", heading: invEs.lowStock.title },
  {
    // Below 768 px the grid is a list with the same toolbar (docs/design.md 11.7).
    name: "bulk editor",
    path: "/inventory/bulk-editor",
    heading: invEs.bulk.title,
    actions: (page) => [
      button(page, v.bulk.toolbar.action),
      link(page, v.bulk.toolbar.history),
      isPhone(page) ? page.locator("li[data-row]") : page.getByRole("grid"),
    ],
  },
  {
    name: "bulk history",
    path: "/inventory/bulk-editor/history",
    heading: v.bulk.history.title,
  },
];

// An order's number comes from the database (P<year>-NNNN).
const orderNumber = /^P\d{4}-\d{4,}$/;
const deliveryNumber = /^A\d{4}-\d{4,}$/;

const salesScreens: Screen[] = [
  {
    name: "orders",
    path: "/sales/orders",
    heading: salesEs.order.plural,
    // A new order starts as a quotation: "Nuevo presupuesto" (the model's label.create).
    actions: (page) => [search(page), link(page, salesEs.palette.newQuotation)],
  },
  {
    name: "an order",
    path: `/sales/orders/${seededOrders.sent}`,
    heading: orderNumber,
    actions: (page) => [
      button(page, salesEs.status.confirm),
      // A sent order is still a quotation (round 2, C11).
      button(page, salesEs.status.cancelQuotation),
      link(page, salesEs.pdf.download),
      ...save(page),
    ],
  },
  {
    name: "an order's lines",
    path: `/sales/orders/${seededOrders.sent}?tab=lines`,
    heading: orderNumber,
    actions: (page) => [button(page, salesEs.lines.add)],
  },
  {
    name: "a partially delivered order's lines",
    path: `/sales/orders/${seededOrders.partial}?tab=lines`,
    heading: orderNumber,
    actions: (page) => [page.getByText(salesEs.lines.locked)],
  },
  {
    name: "a partially delivered order's delivery notes",
    path: `/sales/orders/${seededOrders.partial}?tab=deliveries`,
    heading: orderNumber,
    actions: (page) => [button(page, salesEs.deliveries.create), link(page, salesEs.pdf.download)],
  },
  {
    name: "delivery notes",
    path: "/sales/deliveries",
    heading: salesEs.delivery.plural,
    actions: (page) => [search(page)],
  },
  {
    name: "a draft delivery note",
    path: `/sales/deliveries/${seededDeliveries.draft}?tab=lines`,
    heading: deliveryNumber,
    actions: (page) => [
      button(page, salesEs.deliveries.validate),
      link(page, salesEs.pdf.download),
    ],
  },
  {
    name: "a validated delivery note",
    path: `/sales/deliveries/${seededDeliveries.validated}`,
    heading: deliveryNumber,
    actions: (page) => [link(page, salesEs.pdf.download)],
  },
  {
    name: "a new order",
    path: "/sales/orders/new",
    heading: salesEs.palette.newQuotation,
    actions: save,
  },
];

// An issued invoice's reference is its number (F<year>-NNNN); a draft's a provisional one.
const invoiceNumber = /^F\d{4}-\d{4,}$/;
const draftReference = /^#[0-9A-F]{8}$/;

const invoicingScreens: Screen[] = [
  {
    name: "invoices",
    path: "/invoicing/invoices",
    heading: billEs.invoice.plural,
    actions: listActions,
  },
  {
    name: "a draft invoice",
    path: `/invoicing/invoices/${seededInvoices.draft}`,
    heading: draftReference,
    actions: (page) => [
      button(page, billEs.issue.action),
      link(page, billEs.pdf.download),
      ...save(page),
    ],
  },
  {
    name: "a draft invoice's lines",
    path: `/invoicing/invoices/${seededInvoices.draft}?tab=lines`,
    heading: draftReference,
    actions: (page) => [button(page, billEs.lines.add)],
  },
  {
    name: "an issued invoice",
    path: `/invoicing/invoices/${seededInvoices.issued}`,
    heading: invoiceNumber,
    actions: (page) => [link(page, billEs.pdf.download), page.getByText(billEs.locks.issued)],
  },
  {
    name: "an overdue invoice",
    path: `/invoicing/invoices/${seededInvoices.overdue}`,
    heading: invoiceNumber,
    actions: (page) => [
      button(page, billEs.payments.register),
      button(page, billEs.rectify.action),
      link(page, billEs.pdf.download),
    ],
  },
  {
    name: "a paid invoice's payments",
    path: `/invoicing/invoices/${seededInvoices.issued}?tab=payments`,
    heading: invoiceNumber,
    actions: (page) => [page.getByRole("heading", { level: 2, name: billEs.payments.title })],
  },
  {
    name: "a rectifying invoice",
    path: `/invoicing/invoices/${seededInvoices.rectifying}`,
    heading: /^R\d{4}-\d{4,}$/,
    actions: (page) => [page.getByTestId("invoice-rectifies"), link(page, billEs.pdf.download)],
  },
  {
    name: "a customer's invoices",
    path: `/crm/contacts/${seeded.company}?tab=invoices`,
    heading: seededCompany,
    actions: (page) => [page.getByRole("link", { name: invoiceNumber }).filter({ visible: true })],
  },
  {
    name: "a new invoice",
    path: "/invoicing/invoices/new",
    heading: fill(v.create.title, { model: billEs.invoice.singular }),
    actions: save,
  },
];

const settingsScreens: Screen[] = [
  { name: "settings", path: "/settings", heading: es.settings.title },
  { name: "profile", path: "/settings/profile", heading: s.profile.title, actions: save },
  {
    name: "access keys",
    path: "/settings/access-keys?type=mcp",
    heading: es.keys.title,
    actions: (page) => [button(page, es.keys.new)],
  },
  {
    name: "REST keys",
    path: "/settings/access-keys?type=rest",
    heading: es.keys.rest.title,
    actions: (page) => [button(page, es.keys.new)],
  },
  { name: "company", path: "/settings/company", heading: s.company.title, actions: save },
  { name: "languages", path: "/settings/languages", heading: s.languages.title },
  { name: "taxes", path: "/settings/taxes", heading: s.taxes.title },
  { name: "invoice series", path: "/settings/invoice-series", heading: s.invoiceSeries.title },
  {
    name: "users",
    path: "/settings/users",
    heading: es.models.core_user.plural,
    actions: (page) => [search(page)],
  },
  { name: "custom fields", path: "/settings/custom-fields", heading: s.customFields.title },
  { name: "modules", path: "/settings/modules", heading: s.modules.title },
  {
    name: "webhooks",
    path: "/settings/webhooks",
    heading: es.webhooks.title,
    actions: (page) => [button(page, es.webhooks.new)],
  },
  {
    name: "audit log",
    path: "/settings/audit",
    heading: s.audit.title,
    actions: (page) => [
      page.getByRole("button", { name: new RegExp(`^${v.filters.button}`) }).filter({
        visible: true,
      }),
    ],
  },
];

test.afterAll(async () => {
  await closeHelpers();
});

test.describe("layout and smoke", { tag: ["@mobile", "@tablet"] }, () => {
  test.describe.configure({ timeout: 180_000 });

  test.beforeEach(async ({ page }) => {
    await signIn(page, admin);
  });

  test("the dashboard, and the drawer's navigation to each area", async ({ page }) => {
    await expect(page.getByRole("region", { name: sh.dashboard.widgets })).toBeVisible();
    await expect(page.getByRole("button", { name: sh.search.open })).toBeVisible();
    await noHorizontalScroll(page);
    await navigateByDrawer(page, crmEs.menu.contacts, crmEs.contact.plural);
    await navigateByDrawer(page, crmEs.menu.pipeline, crmEs.pipeline.title);
    await navigateByDrawer(page, invEs.menu.products, invEs.product.plural);
    await navigateByDrawer(page, invEs.menu.lowStock, invEs.lowStock.title);
    await navigateByDrawer(page, salesEs.menu.orders, salesEs.order.plural);
    await navigateByDrawer(page, salesEs.menu.deliveries, salesEs.delivery.plural);
    await navigateByDrawer(page, billEs.menu.invoices, billEs.invoice.plural);
    await navigateByDrawer(page, sh.menu.settings, es.settings.title);
    await navigateByDrawer(
      page,
      sh.menu.dashboard,
      fill(es.auth.home.greeting, { name: admin.displayName }),
    );
  });

  test("the CRM screens", async ({ page }) => {
    for (const screen of crmScreens) await checkScreen(page, screen);
  });

  test("the inventory screens", async ({ page }) => {
    for (const screen of inventoryScreens) await checkScreen(page, screen);
  });

  test("the sales screens", async ({ page }) => {
    for (const screen of salesScreens) await checkScreen(page, screen);
  });

  test("the invoicing screens", async ({ page }) => {
    for (const screen of invoicingScreens) await checkScreen(page, screen);
  });

  test("the settings screens and the audit log", async ({ page }) => {
    for (const screen of settingsScreens) await checkScreen(page, screen);
  });
});
