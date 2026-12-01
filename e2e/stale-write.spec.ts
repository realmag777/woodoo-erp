// The stale-write check with two sessions (carried over from 3b; core: SaveInput.expectedVersion):
// the manager and the warehouse person open the same product; the manager saves first; the
// warehouse person's save of the page they loaded is refused with "changed meanwhile, reload" and
// changes nothing; after a reload it goes through. The same for the stock adjustment dialog: a
// stock moved meanwhile is refused. Desktop only (one screen size is enough for the rule); the
// product carries this run's tag and is removed afterwards.
import { expect, test, type Browser, type Page } from "@playwright/test";

import es from "../messages/es.json";
import invEs from "../modules/inventory/i18n/es.json";

import { closeHelpers, demoUser, field, signIn } from "./helpers/auth";
import { guestSpanish } from "./helpers/guest-language";
import { closeInventoryDb, onHand, removeInventoryRows, seedProduct } from "./helpers/inventory";
import { runTag } from "./helpers/users";

const v = es.views;
const p = invEs.product;
const a = invEs.adjust;
const tag = runTag();
// The "saved meanwhile" message without the name of who saved.
const staleText = v.form.staleBy.replace("{name} ", "").split(".")[0] as string;

async function session(browser: Browser, role: "manager" | "warehouse"): Promise<Page> {
  const context = await browser.newContext({
    storageState: guestSpanish,
    viewport: { width: 1280, height: 800 },
  });
  const page = await context.newPage();
  await signIn(page, demoUser(role));
  return page;
}

test.afterAll(async () => {
  await removeInventoryRows(tag);
  await closeInventoryDb();
  await closeHelpers();
});

test("a save of a record changed meanwhile is refused until the page is reloaded", async ({
  browser,
  page,
}) => {
  test.skip((page.viewportSize()?.width ?? 1280) < 1024, "one screen size is enough here");
  test.setTimeout(180_000);
  const name = `${tag} Nivel de burbuja 60 cm`;
  const id = await seedProduct(name, { stock: 5 });
  const [manager, warehouse] = await Promise.all([
    session(browser, "manager"),
    session(browser, "warehouse"),
  ]);
  try {
    for (const each of [manager, warehouse]) {
      await each.goto(`/inventory/products/${id}`);
      await expect(each.getByRole("heading", { level: 1, name })).toBeVisible();
    }

    // The manager saves first.
    await field(manager, p.fields.sale_price).fill("18,90");
    await manager.getByRole("button", { name: v.form.save }).click();
    await expect(manager.getByRole("dialog").filter({ hasText: v.form.saved })).toBeVisible();

    // The warehouse person's page is now stale: refused, nothing changed — and what they typed
    // stays in the form, with who saved meanwhile and a reload (user testing J06).
    await field(warehouse, p.fields.description).fill("Con estuche");
    await warehouse.getByRole("button", { name: v.form.save }).click();
    const conflict = warehouse.getByRole("alert").filter({ hasText: staleText });
    await expect(conflict).toBeVisible();
    await expect(conflict).toContainText(demoUser("manager").displayName);
    await expect(field(warehouse, p.fields.description)).toHaveValue("Con estuche");
    await expect(field(warehouse, p.fields.sale_price)).toHaveValue("15,00");
    await warehouse.getByRole("button", { name: v.form.reload }).click();
    await expect(conflict).toBeHidden();
    // The manager's price comes in; the description typed here is kept.
    await expect(field(warehouse, p.fields.sale_price)).toHaveValue("18,90");
    await expect(field(warehouse, p.fields.description)).toHaveValue("Con estuche");

    // After the reload the same save goes through.
    await warehouse.getByRole("button", { name: v.form.save }).click();
    await expect(warehouse.getByRole("dialog").filter({ hasText: v.form.saved })).toBeVisible();
    // And a second save right away carries the version of the first.
    await field(warehouse, p.fields.description).fill("Con estuche rígido");
    await warehouse.getByRole("button", { name: v.form.save }).click();
    await expect(
      warehouse.getByRole("dialog").filter({ hasText: v.form.saved }).last(),
    ).toBeVisible();
    await expect(warehouse.getByRole("alert").filter({ hasText: staleText })).toHaveCount(0);

    // The stock adjustment: the warehouse person's dialog shows 5; the manager adjusts first.
    for (const each of [manager, warehouse]) {
      await each.goto(`/inventory/products/${id}?tab=stock`);
      await each.getByRole("button", { name: a.open }).click();
    }
    const managerDialog = manager.getByRole("dialog", { name: a.title });
    // A count: the dialog starts on "goods in / out".
    await managerDialog.getByRole("radio", { name: a.modes.set }).check();
    await managerDialog.getByLabel(a.quantitySet).fill("7");
    await managerDialog.getByLabel(a.reason).fill("Recuento");
    await managerDialog.getByRole("button", { name: a.confirm }).click();
    await expect(managerDialog).toBeHidden();
    await expect.poll(() => onHand(id)).toBe("7.000");
    const warehouseDialog = warehouse.getByRole("dialog", { name: a.title });
    // A count: the dialog starts on "goods in / out".
    await warehouseDialog.getByRole("radio", { name: a.modes.set }).check();
    await warehouseDialog.getByLabel(a.quantitySet).fill("4");
    await warehouseDialog.getByLabel(a.reason).fill("Recuento");
    await warehouseDialog.getByRole("button", { name: a.confirm }).click();
    await expect(warehouseDialog.getByText(es.errors.records.stale)).toBeVisible();
    expect(await onHand(id)).toBe("7.000");
  } finally {
    await manager.context().close();
    await warehouse.context().close();
  }
});

/** Holds the page's refreshes (GET of its server payload, header `rsc`) for `ms`. */
async function slowRefreshes(page: Page, path: string, ms: number): Promise<void> {
  await page.route(`**${path}*`, async (route) => {
    const request = route.request();
    const headers = request.headers();
    if (request.method() === "GET" && headers.rsc === "1" && !headers["next-router-prefetch"]) {
      await new Promise((resolve) => setTimeout(resolve, ms));
    }
    await route.continue().catch(() => undefined);
  });
}

test("after an Undo the form and the stock dialog carry the new version before the refresh", async ({
  page,
}) => {
  test.skip((page.viewportSize()?.width ?? 1280) < 1024, "one screen size is enough here");
  test.setTimeout(180_000);
  const name = `${tag} Escalera de aluminio`;
  const id = await seedProduct(name, { stock: 5 });
  await signIn(page, demoUser("warehouse"));
  await page.goto(`/inventory/products/${id}?tab=stock`);
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  await slowRefreshes(page, `/inventory/products/${id}`, 5_000);
  const undoToast = async (text: string) => {
    const toast = page.getByRole("dialog").filter({ hasText: text });
    await toast.getByRole("button", { name: v.form.undo }).focus();
    await page.keyboard.press("Enter");
    const undo = page.getByRole("dialog", { name: v.undo.title });
    await undo
      .getByRole("button", {
        name: (/one \{([^}]*)\}/.exec(v.undo.apply)?.[1] ?? "").replace("#", "1"),
      })
      .click();
    await expect(undo).toBeHidden();
  };
  const adjust = async (quantity: string) => {
    await page.getByRole("button", { name: a.open }).click();
    const dialog = page.getByRole("dialog", { name: a.title });
    // A count: the dialog starts on "goods in / out".
    await dialog.getByRole("radio", { name: a.modes.set }).check();
    await dialog.getByLabel(a.quantitySet).fill(quantity);
    await dialog.getByLabel(a.reason).fill("Recuento");
    await dialog.getByRole("button", { name: a.confirm }).click();
    await expect(dialog).toBeHidden();
  };

  // The stock dialog: adjust, undo, adjust again at once.
  await adjust("8");
  await expect.poll(() => onHand(id)).toBe("8.000");
  await undoToast(a.done.split(":")[0] as string);
  await expect.poll(() => onHand(id)).toBe("5.000");
  await adjust("6");
  await expect.poll(() => onHand(id)).toBe("6.000");
  await expect(page.getByText(es.errors.records.stale)).toHaveCount(0);

  // The form: save, undo, save again at once.
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await page.goto(`/inventory/products/${id}`);
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  await slowRefreshes(page, `/inventory/products/${id}`, 5_000);
  await field(page, p.fields.description).fill("Siete peldaños");
  await page.getByRole("button", { name: v.form.save }).click();
  await undoToast(v.form.saved);
  await field(page, p.fields.description).fill("Ocho peldaños");
  await page.getByRole("button", { name: v.form.save }).click();
  await expect(page.getByRole("dialog").filter({ hasText: v.form.saved }).last()).toBeVisible();
  await expect(page.getByRole("alert").filter({ hasText: es.errors.records.stale })).toHaveCount(0);
  await page.unrouteAll({ behavior: "ignoreErrors" });
});
