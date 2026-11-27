// Turning the inventory module off and on at runtime (DIRECTRICES 1.7; brief 4a): disabled, its
// menu entries, pages (a real 404), palette commands and product results, the product image route
// and the dashboard widget disappear; enabled again, all of them come back. Plus the IDOR of a
// product's page and image for a role without read on products (every role reads products by
// default, so the readonly role's level is lowered for the test and put back). And the bulk
// editor's column chooser (brief 4b), which needs a custom field of the products.
// All change what every other spec relies on: this file runs in its own project, after all the
// others, one test at a time (the shared-state journal of helpers/crm.ts puts things back if a run
// dies).
import { expect, test, type Page } from "@playwright/test";

import es from "../messages/es.json";
import invEs from "../modules/inventory/i18n/es.json";
import billEs from "../modules/invoicing/i18n/es.json";
import salesEs from "../modules/sales/i18n/es.json";

import { closeHelpers, demoUser, signIn } from "./helpers/auth";
import {
  closeCrmDb,
  lowerLevelForSpec,
  recordSharedChange,
  restoreSharedState,
} from "./helpers/crm";
import {
  closeInventoryDb,
  createProductField,
  removeInventoryRows,
  removeProductFields,
  seedCategoryProducts,
  seededProducts,
} from "./helpers/inventory";
import { runTag } from "./helpers/users";

test.describe.configure({ mode: "serial", timeout: 180_000 });

const s = es.settings.modules;
const moduleName = invEs.module.name;
const hammer = seededProducts.hammer;

const sidebar = (page: Page) => page.getByRole("navigation", { name: es.shell.nav.label });
const palette = (page: Page) => page.getByRole("dialog", { name: es.shell.palette.title });

/** Each server bundle reads module states with a short cache (10 s): retry until it shows. */
async function eventually(check: () => Promise<void>): Promise<void> {
  await expect(check).toPass({ timeout: 45_000, intervals: [1_000, 2_000, 3_000] });
}

async function toggle(page: Page, enabled: boolean, name = moduleName): Promise<void> {
  await page.goto("/settings/modules");
  const control = page.getByRole("switch", { name: s.switch.replace("{name}", name) });
  await expect(control).toHaveAttribute("aria-checked", enabled ? "false" : "true");
  await control.click();
  if (!enabled) {
    const dialog = page.getByRole("dialog", { name: s.disableTitle.replace("{name}", name) });
    await dialog.getByRole("button", { name: s.disableConfirm.replace("{name}", name) }).click();
  }
  await expect(
    page.getByRole("dialog").filter({ hasText: enabled ? s.enabledDone : s.disabledDone }),
  ).toBeVisible();
  await expect(control).toHaveAttribute("aria-checked", enabled ? "true" : "false");
}

/** Types into the palette and checks whether an option shows (a record or a command). */
async function paletteShows(page: Page, text: string, option: string, shown: boolean) {
  await page.keyboard.press("Control+k");
  await expect(page.getByRole("combobox", { name: es.shell.palette.input })).toBeFocused();
  await page.keyboard.type(text);
  const options = palette(page).getByRole("option", { name: option });
  if (shown) {
    await expect(options.first()).toBeVisible();
  } else {
    await expect(palette(page).getByText(es.shell.palette.empty)).toBeVisible();
    await page.waitForTimeout(1_500);
    await expect(options).toHaveCount(0);
  }
  await page.keyboard.press("Escape");
  await expect(palette(page)).toBeHidden();
}

test.afterAll(async () => {
  await restoreSharedState();
  await closeCrmDb();
  await closeInventoryDb();
  await closeHelpers();
});

test("disabling the module hides it everywhere; enabling it brings it back", async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 1280) < 1024, "the sidebar is the desktop's");
  await signIn(page, demoUser("admin"));
  const productUrl = `/inventory/products/${hammer.id}`;
  const modulePaths = [
    "/inventory/products",
    productUrl,
    "/inventory/products/new",
    "/inventory/categories",
    "/inventory/moves",
    "/inventory/low-stock",
  ];
  const widget = page.getByTestId("widget-low-stock");

  await expect(sidebar(page).getByRole("link", { name: invEs.menu.products })).toBeVisible();
  await expect(widget).toBeVisible();
  await paletteShows(page, "Martillo", hammer.name, true);

  // Sales needs this module (and invoicing needs sales): off first, on again last (DIRECTRICES 1.7).
  recordSharedChange({ kind: "module", module: "invoicing" });
  await toggle(page, false, billEs.module.name);
  recordSharedChange({ kind: "module", module: "sales" });
  await toggle(page, false, salesEs.module.name);
  recordSharedChange({ kind: "module", module: "inventory" });
  await toggle(page, false);
  await eventually(async () => {
    for (const path of modulePaths) {
      const answer = await page.request.get(path, { maxRedirects: 0 });
      expect(answer.status(), path).toBe(404);
    }
  });
  // The image route answers nothing for a model of a disabled module.
  const image = await page.request.get(`/api/images/inventory.product/${hammer.id}/image_path`);
  expect(image.status()).toBe(404);
  await page.goto("/");
  await expect(sidebar(page).getByRole("link").first()).toBeVisible();
  for (const label of Object.values(invEs.menu)) {
    await expect(sidebar(page).getByRole("link", { name: label })).toHaveCount(0);
  }
  await expect(widget).toHaveCount(0);
  await paletteShows(page, "Martillo", hammer.name, false);
  await paletteShows(page, invEs.palette.newProduct, invEs.palette.newProduct, false);

  await toggle(page, true);
  await toggle(page, true, salesEs.module.name);
  await toggle(page, true, billEs.module.name);
  await eventually(async () => {
    for (const path of modulePaths) {
      const answer = await page.request.get(path, { maxRedirects: 0 });
      expect(answer.status(), path).toBe(200);
    }
  });
  await eventually(async () => {
    await page.goto(productUrl);
    await expect(page.getByRole("heading", { level: 1, name: hammer.name })).toBeVisible({
      timeout: 2_000,
    });
  });
  const tabs = page.getByRole("navigation", { name: es.views.record.tabs });
  await expect(tabs.getByRole("link", { name: invEs.tabs.stock })).toBeVisible();
  await expect(page.getByRole("button", { name: invEs.adjust.open })).toBeVisible();
  await expect(sidebar(page).getByRole("link", { name: invEs.menu.products })).toBeVisible();
  await paletteShows(page, invEs.palette.newProduct, invEs.palette.newProduct, true);
  await page.goto("/");
  await expect(widget).toBeVisible();
});

test("a role without read on products gets the denied state for a product's id", async ({
  page,
}) => {
  test.skip((page.viewportSize()?.width ?? 1280) < 1024, "one screen size is enough here");
  await lowerLevelForSpec("readonly", "inventory.product", "none");
  try {
    await signIn(page, demoUser("readonly"));
    await page.goto(`/inventory/products/${hammer.id}`);
    await expect(page.getByRole("alert").filter({ hasText: es.views.denied.title })).toBeVisible();
    await expect(page.getByText(hammer.name)).toHaveCount(0);
    await expect(sidebar(page).getByRole("link", { name: invEs.menu.products })).toHaveCount(0);
    // Nor its image, nor the low-stock page, nor the widget.
    const image = await page.request.get(`/api/images/inventory.product/${hammer.id}/image_path`);
    expect(image.status()).toBe(403);
    await page.goto("/inventory/low-stock");
    await expect(page.getByRole("alert").filter({ hasText: es.views.denied.title })).toBeVisible();
    await page.goto("/");
    await expect(page.getByTestId("widget-low-stock")).toHaveCount(0);
  } finally {
    await restoreSharedState();
  }
});

// A custom field of the products changes their form, list and CSV for every other spec: here,
// alone. The bulk editor's column chooser adds it to the grid (the choice in the address, kept
// by the filter chips); while the grid has pending edits the chooser is locked.
test("the bulk editor's column chooser adds a custom column, and is locked while edits wait", async ({
  page,
}) => {
  test.skip((page.viewportSize()?.width ?? 1280) < 1024, "the grid is the desktop's");
  const tag = runTag();
  const key = `e2e_col_${tag.replace(/[^a-z0-9]/gi, "").toLowerCase()}`.slice(0, 40);
  const b = es.views.bulk;
  const label = `Color ${tag}`;
  await createProductField(key, { es: label, en: label });
  try {
    const { categoryId } = await seedCategoryProducts(`Chaquetas ${tag}`, 2, 1500);
    await signIn(page, demoUser("warehouse"));
    await page.goto(`/inventory/bulk-editor?f[category][in]=${categoryId}`);
    await expect(page.getByRole("grid")).toHaveAttribute("aria-rowcount", "3");
    const columns = page.getByRole("button", { name: b.columns.title });

    await columns.click();
    const chooser = page.getByRole("dialog", { name: b.columns.title });
    await chooser.getByRole("checkbox", { name: label }).check();
    await chooser.getByRole("button", { name: b.columns.apply }).click();
    await expect(page).toHaveURL(new RegExp(`cols=${key}`));
    await expect(page.getByRole("columnheader", { name: label })).toBeVisible();
    // Removing the filter keeps the chosen column.
    const removePrefix = es.views.filters.remove.replace("{filter}", "").trim();
    await expect(page.locator(`a[aria-label^="${removePrefix}"]`).first()).toHaveAttribute(
      "href",
      new RegExp(`cols=${key}`),
    );

    // An edit waits: the chooser is locked, with the reason.
    await page.locator("#grid-cell-0-3").focus();
    await page.keyboard.type("20");
    await page.keyboard.press("Enter");
    await expect(page.locator("[data-pending]")).toHaveCount(1);
    await expect(columns).toHaveAttribute("aria-disabled", "true");
    await expect(columns).toHaveAttribute("title", es.views.leaveGuard.cue);
  } finally {
    await removeProductFields([key]);
    await removeInventoryRows(tag);
  }
});
