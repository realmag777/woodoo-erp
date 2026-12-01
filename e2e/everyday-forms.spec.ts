// Everyday forms, the warehouse and the phone (user testing round 1, task C). On the desktop: a
// refused save keeps what was typed and names the duplicate field (P02); relation pickers are
// searched (C12) and narrowed (C08); new records start sensibly (P, C07, J14); leaving a half
// filled form asks first (C14, J16); a photo uploads as soon as it is chosen (P03); stock is
// counted in whole units, goods in are an "Entrada" (P01, P); a double click keeps a dialog open;
// a draft delivery note's order is read-only (P); "Presupuestos" in the menu (C11); a company's
// people (C06); the pipeline fits 1280 px (C10); the invoice's customer is a link (J14); a
// choice's option value follows its text (L); stock moves are filtered by their source (task B
// review); "Undo" only for who may undo (task B review). On a 390 px phone (@mobile): the date
// picker fits and takes a time (C05), stock reads "22 ud" with its label (P04), tel: and mailto:
// links (C16), invoice dates with labels (J17), no key hints in the palette (P).
import { expect, test, type Page } from "@playwright/test";
import postgres from "postgres";

import es from "../messages/es.json";
import crmEs from "../modules/crm/i18n/es.json";
import invEs from "../modules/inventory/i18n/es.json";
import invoEs from "../modules/invoicing/i18n/es.json";
import salesEs from "../modules/sales/i18n/es.json";

import { closeHelpers, demoUser, field, signIn } from "./helpers/auth";
import { closeCrmDb, removeCrmRows } from "./helpers/crm";
import { requireEnv } from "./helpers/env";
import { closeInventoryDb, movesOf, removeInventoryRows, seedProduct } from "./helpers/inventory";
import { seededInvoices } from "./helpers/invoicing";
import {
  closeSalesDb,
  removeSalesRows,
  seedCustomer,
  seedDraftOrder,
  seedSaleProduct,
  seededDeliveries,
} from "./helpers/sales";
import { runTag } from "./helpers/users";

const v = es.views;
const p = invEs.product;
const a = invEs.adjust;
const tag = runTag();
const pngBytes = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);
const toast = (page: Page, text: string) => page.getByRole("dialog").filter({ hasText: text });
const fill = (text: string, values: Record<string, string>) =>
  Object.entries(values).reduce((out, [name, value]) => out.replace(`{${name}}`, value), text);

/** A relation picker (a combobox) by its field label. */
const picker = (page: Page, label: string) =>
  page.getByRole("combobox", { name: new RegExp(`^${label}\\s*\\*?$`) }).filter({ visible: true });

test.afterAll(async () => {
  // Deals and activities first: the run's customers carry both orders and deals.
  await systemSql(async (sql) => {
    await sql`delete from app.crm_activities where contact_id in
      (select id from app.crm_contacts where name like ${`%${tag}%`})`;
    await sql`delete from app.crm_deals where contact_id in
      (select id from app.crm_contacts where name like ${`%${tag}%`})`;
    await sql`update app.crm_contacts set company_id = null where name like ${`%${tag}%`}`;
  });
  await removeSalesRows(tag);
  await removeCrmRows(tag);
  await removeInventoryRows(tag);
  await closeSalesDb();
  await closeCrmDb();
  await closeInventoryDb();
  await closeHelpers();
});

test.describe("on the desktop", () => {
  test.describe.configure({ timeout: 150_000 });
  test.skip(({ viewport }) => (viewport?.width ?? 1280) < 1024, "full flows run on the desktop");

  test("a new product starts sensibly, keeps what was typed on a duplicate SKU (P, P02)", async ({
    page,
  }) => {
    await seedProduct(`${tag} Taco químico`, { stock: 1 });
    await signIn(page, demoUser("warehouse"));
    await page.goto("/inventory/products/new");
    // Active, a product, in units, with the company's general VAT; no category is "Sin categoría".
    await expect(page.getByRole("switch", { name: p.fields.active })).toBeChecked();
    await expect(page.getByRole("combobox", { name: new RegExp(`^${p.fields.unit}`) })).toHaveText(
      /ud/,
    );
    await expect(
      page.getByRole("combobox", { name: new RegExp(`^${p.fields.tax_rate}`) }),
    ).toHaveText(/IVA general/);
    await expect(picker(page, p.fields.category)).toHaveValue("");

    const duplicateSku = (await skuOf(`${tag} Taco químico`)) as string;
    await field(page, p.fields.sku).fill(duplicateSku);
    await field(page, p.fields.name).fill(`${tag} Taco químico bis`);
    await field(page, p.fields.sale_price).fill("6,95");
    await field(page, p.fields.min_stock).fill("20");
    await field(page, p.fields.description).fill("Para hormigón");
    await page.getByRole("button", { name: v.form.save }).click();
    // The error is on the SKU field; nothing typed is lost.
    await expect(page.getByText(es.errors.records.duplicate).first()).toBeVisible();
    await expect(field(page, p.fields.sku)).toHaveAttribute("aria-invalid", "true");
    await expect(field(page, p.fields.name)).toHaveValue(`${tag} Taco químico bis`);
    await expect(field(page, p.fields.sale_price)).toHaveValue("6,95");
    await expect(field(page, p.fields.min_stock)).toHaveValue("20");
    await expect(field(page, p.fields.description)).toHaveValue("Para hormigón");
    // A new SKU saves it, active.
    await field(page, p.fields.sku).fill(`${tag}-NEW`);
    await page.getByRole("button", { name: v.form.save }).click();
    await expect(
      page.getByRole("heading", { level: 1, name: `${tag} Taco químico bis` }),
    ).toBeVisible();
    await expect(page.getByRole("switch", { name: p.fields.active })).toBeChecked();
  });

  test("a photo uploads when chosen; stock in whole units, goods in an Entrada (P03, P01, P)", async ({
    page,
  }) => {
    const name = `${tag} Destornillador plano 6 mm`;
    const id = await seedProduct(name, { stock: 57 });
    await signIn(page, demoUser("warehouse"));
    await page.goto(`/inventory/products/${id}`);
    await page.waitForLoadState("networkidle");
    await page
      .locator("#image-image_path")
      .setInputFiles({ name: "foto.png", mimeType: "image/png", buffer: pngBytes });
    await expect(toast(page, v.images.saved)).toBeVisible();
    await expect(page.getByTestId("record-image")).toBeVisible();
    await expect(page.getByRole("button", { name: /Subir/ })).toHaveCount(0);

    await page.goto(`/inventory/products/${id}?tab=stock`);
    await page.getByRole("button", { name: a.open }).click();
    const dialog = page.getByRole("dialog", { name: a.title });
    // Goods in / out first, and a hint in whole units.
    await expect(dialog.getByRole("radio", { name: a.modes.delta })).toBeChecked();
    await expect(dialog.getByText(a.helpDeltaWhole)).toBeVisible();
    await dialog.getByLabel(a.quantityDelta).fill("1,5");
    await dialog.getByLabel(a.reason).fill("Recuento caja abierta");
    await dialog.getByRole("button", { name: a.confirm }).click();
    await expect(dialog.getByText(a.errors.whole)).toBeVisible();
    await dialog.getByLabel(a.quantityDelta).fill("15");
    await dialog.getByRole("button", { name: a.confirm }).click();
    await expect(dialog).toBeHidden();
    await expect.poll(async () => (await movesOf(id)).length).toBe(2);
    const moves = await movesOf(id);
    expect(moves.at(-1)).toMatchObject({ kind: "in", quantity: "15.000" });
    await expect(
      page
        .getByRole("cell", { name: invEs.move.kinds.in })
        .or(page.getByText(invEs.move.kinds.in))
        .first(),
    ).toBeVisible();
  });

  test("filters stock moves by their source in words (task B review)", async ({ page }) => {
    await signIn(page, demoUser("warehouse"));
    await page.goto(`/inventory/moves?${new URLSearchParams([["f[source_type][in]", "none"]])}`);
    const chip = page.getByRole("link", { name: new RegExp(invEs.move.sources.none) });
    await expect(chip.first()).toBeVisible();
    await expect(page.getByText("sales.order")).toHaveCount(0);
  });

  test("searchable, narrowed pickers; starting values; leaving asks (C12, C08, C07, J14, C14)", async ({
    page,
  }) => {
    const company = await seedCustomer(`${tag} Suministros Benimaclet S.L.`, "B46972311");
    await seedCustomer(`${tag} Viveros La Huerta S.L.`, "B46765432");
    await signIn(page, demoUser("sales"));

    // A person's company is searched by typing, accents and case aside.
    await page.goto("/crm/contacts/new");
    await page.getByRole("combobox", { name: new RegExp(`^${crmEs.contact.fields.kind}`) }).click();
    await page.getByRole("option", { name: crmEs.contact.kinds.person, exact: true }).click();
    await field(page, crmEs.contact.fields.name).fill(`${tag} Josep Ribes Navarro`);
    const empresa = picker(page, crmEs.contact.fields.company);
    await empresa.fill(`${tag} suministros benim`);
    await expect(page.getByRole("option")).toHaveCount(1);
    await page.getByRole("option", { name: `${tag} Suministros Benimaclet S.L.` }).click();

    // Leaving the half-filled form asks first; staying keeps it.
    let asked = "";
    page.once("dialog", (dialog) => {
      asked = dialog.message();
      void dialog.dismiss();
    });
    await page
      .getByRole("navigation", { name: es.shell.nav.label })
      .getByRole("link", { name: crmEs.menu.pipeline })
      .click();
    await expect.poll(() => asked).toBe(v.form.leave);
    await expect(page).toHaveURL(/\/crm\/contacts\/new/);
    await expect(field(page, crmEs.contact.fields.name)).toHaveValue(`${tag} Josep Ribes Navarro`);
    await page.getByRole("button", { name: v.form.save }).click();
    await expect(
      page.getByRole("heading", { level: 1, name: `${tag} Josep Ribes Navarro` }),
    ).toBeVisible();

    // The company's card lists its people (C06).
    await page.goto(`/crm/contacts/${company}`);
    await page.getByRole("link", { name: crmEs.tabs.people }).click();
    await expect(
      page.getByRole("link", { name: `${tag} Josep Ribes Navarro` }).first(),
    ).toBeVisible();

    // A new deal starts in the first stage, owned by me (C07).
    await page.goto(`/crm/deals/new?contact=${company}`);
    await expect(picker(page, crmEs.deal.fields.stage)).toHaveValue("Nuevo");
    await expect(picker(page, crmEs.deal.fields.owner)).toHaveValue(demoUser("sales").displayName);
    await picker(page, crmEs.deal.fields.stage).click();
    await expect(page.getByRole("option").first()).toHaveText("Nuevo");
    await page.keyboard.press("Escape");
    await field(page, crmEs.deal.fields.title).fill(`${tag} Fontanería 2027`);
    await page.getByRole("button", { name: v.form.save }).click();
    await expect(
      page.getByRole("heading", { level: 1, name: `${tag} Fontanería 2027` }),
    ).toBeVisible();

    // A new activity of the company: assigned to me, only its deals offered (J14, C08).
    await page.goto(`/crm/activities/new?contact=${company}`);
    await expect(picker(page, crmEs.activity.fields.assigned_to)).toHaveValue(
      demoUser("sales").displayName,
    );
    await picker(page, crmEs.activity.fields.deal).click();
    await expect(page.getByRole("option")).toHaveText([`${tag} Fontanería 2027`]);
  });

  test("a double click keeps a dialog open; a draft delivery's order is a read-only link (P)", async ({
    page,
  }) => {
    await signIn(page, demoUser("warehouse"));
    await page.goto(`/sales/deliveries/${seededDeliveries.draft}`);
    await page.getByRole("button", { name: salesEs.deliveries.validate, exact: true }).dblclick();
    const dialog = page.getByRole("dialog").filter({ hasText: salesEs.deliveries.validateText });
    await expect(dialog).toBeVisible();
    await page.waitForTimeout(600);
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: salesEs.deliveries.back }).click();
    await expect(dialog).toBeHidden();
    // "Pedido" is no picker but a link to the order.
    await expect(picker(page, salesEs.delivery.fields.order)).toHaveCount(0);
    await expect(page.getByRole("link", { name: /^P\d{4}-\d{4}$/ }).first()).toBeVisible();
  });

  test("Presupuestos in the menu; Undo only for who may undo; pipeline fits (C11, C10)", async ({
    page,
  }) => {
    const customer = await seedCustomer(`${tag} Hotel Mar Azul S.L.`, "B46765432");
    const productId = await seedSaleProduct(`${tag} Tacos de nailon 8 mm`, {
      price: 290,
      tax: "iva21",
      stock: 20,
    });
    const { orderId } = await seedDraftOrder(customer, {
      productId,
      description: `${tag} Tacos de nailon 8 mm`,
      quantity: "2",
      price: 290,
    });
    await signIn(page, demoUser("sales"));
    await page
      .getByRole("navigation", { name: es.shell.nav.label })
      .getByRole("link", { name: salesEs.menu.quotations })
      .click();
    await expect(page).toHaveURL(/f%5Bstatus%5D%5Bin%5D=draft/);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

    // The salesperson confirms: done, without an "Undo" they could not use.
    await page.goto(`/sales/orders/${orderId}`);
    await page.getByRole("button", { name: salesEs.status.confirm, exact: true }).click();
    const confirmDialog = page.getByRole("dialog", {
      name: new RegExp(salesEs.status.confirmTitle.split("{")[0] as string),
    });
    await confirmDialog.getByRole("button", { name: salesEs.status.confirmApply }).click();
    const done = page.getByRole("dialog").filter({
      hasText: new RegExp((salesEs.status.confirmedDone.split("{order}")[1] as string).trim()),
    });
    await expect(done.first()).toBeVisible();
    await expect(done.getByRole("button", { name: v.form.undo })).toHaveCount(0);

    // The pipeline's five stages fit a 1280 px screen.
    await page.goto("/crm/pipeline");
    const lost = page.locator('section[data-stage="Perdido"]');
    await expect(lost).toBeVisible();
    const box = await lost.boundingBox();
    expect((box?.x ?? 9999) + (box?.width ?? 0)).toBeLessThanOrEqual(1280);
  });

  test("an issued invoice links its customer (J14)", async ({ page }) => {
    await signIn(page, demoUser("manager"));
    await page.goto(`/invoicing/invoices/${seededInvoices.overdue}`);
    const link = page
      .getByRole("main")
      .getByRole("link", { name: /Construcciones Levante/ })
      .first();
    await expect(link).toHaveAttribute("href", /^\/crm\/contacts\/[0-9a-f-]{36}$/);
  });

  test("a choice's option value follows its text (L)", async ({ page }) => {
    await signIn(page, demoUser("admin"));
    await page.goto("/settings/custom-fields?model=crm.contact");
    await page.getByRole("button", { name: es.customFields.add }).click();
    const dialog = page.getByRole("dialog");
    await dialog
      .getByRole("combobox", { name: new RegExp(`^${es.customFields.form.type}`) })
      .click();
    await page.getByRole("option", { name: es.customFields.types.choice, exact: true }).click();
    await dialog.getByRole("button", { name: es.customFields.form.addOption }).click();
    await dialog
      .getByLabel(
        new RegExp(
          `^${fill(es.customFields.form.optionLabel, { number: "1", language: "Español" }).replace(/[()]/g, "\\$&")}`,
        ),
      )
      .fill("Construcción");
    await expect(
      dialog.getByLabel(new RegExp(`^${fill(es.customFields.form.optionValue, { number: "1" })}`)),
    ).toHaveValue("construccion");
    await dialog.getByRole("button", { name: es.customFields.form.cancel }).click();
  });
});

test.describe("on a 390 px phone @mobile", () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test.describe.configure({ timeout: 120_000 });
  test.skip(({ isMobile }) => !isMobile, "the phone pass (mobile project)");

  test("the date picker fits and takes a time; stock with its unit and label (C05, P04)", async ({
    page,
  }) => {
    const name = `${tag} Martillo de carpintero`;
    await seedProduct(name, { stock: 22 });
    await signIn(page, demoUser("sales"));
    await page.goto("/crm/activities/new");
    await page
      .getByRole("button", {
        name: fill(v.datePicker.open, { field: crmEs.activity.fields.due_at }),
      })
      .click();
    const popup = page.locator('[data-slot="popover"]');
    await expect(page.getByRole("grid")).toBeVisible();
    const box = await popup.boundingBox();
    expect(box?.y ?? -1).toBeGreaterThanOrEqual(0);
    expect((box?.y ?? 0) + (box?.height ?? 9999)).toBeLessThanOrEqual(844);
    await page.getByRole("grid").getByRole("button").filter({ hasText: /^15$/ }).first().click();
    const time = page.getByLabel(v.datePicker.time, { exact: true });
    await time.fill("09:30");
    await page.getByRole("button", { name: v.datePicker.done }).click();
    await expect(field(page, crmEs.activity.fields.due_at)).toHaveValue(/ 09:30$/);

    await page.goto(`/inventory/products?q=${encodeURIComponent(name)}`);
    const card = page.getByRole("link", { name: new RegExp(name) }).filter({ visible: true });
    await expect(card).toContainText(`${p.fields.available}: 22 ud`);
  });

  test("calls and writes from a contact; dated invoices; no key hints (C16, J17, P)", async ({
    page,
  }) => {
    await signIn(page, demoUser("sales"));
    await page.goto("/crm/contacts?q=Construcciones%20Levante");
    await page
      .getByRole("link", { name: /Construcciones Levante/ })
      .first()
      .click();
    await expect(page.locator('a[href^="tel:"]').first()).toBeVisible();

    await page.goto("/invoicing/invoices");
    await expect(
      page.getByText(`${invoEs.invoice.fields.dueDate}:`).filter({ visible: true }).first(),
    ).toBeVisible();

    await page.getByRole("button", { name: es.shell.search.open }).first().click();
    const palette = page.getByRole("dialog", { name: es.shell.palette.title });
    await expect(palette).toBeVisible();
    await expect(palette.getByText(es.shell.palette.hint)).toBeHidden();
    await expect(palette.getByRole("button", { name: new RegExp(es.common.close) })).toBeVisible();
  });
});

/** Runs `fn` as a system job on the local database (DATABASE_URL), for setup and cleanup. */
async function systemSql<T>(fn: (sql: postgres.TransactionSql) => Promise<T>): Promise<T> {
  const sql = postgres(requireEnv("DATABASE_URL"), { prepare: false, max: 1, onnotice: () => {} });
  try {
    return (await sql.begin(async (tx) => {
      await tx`select set_config('app.actor_type', 'system', true)`;
      return fn(tx);
    })) as T;
  } finally {
    await sql.end({ timeout: 5 });
  }
}

async function skuOf(name: string): Promise<string | undefined> {
  const [row] = await systemSql(
    (sql) => sql<{ sku: string }[]>`select sku from app.inventory_products where name = ${name}`,
  );
  return row?.sku;
}
