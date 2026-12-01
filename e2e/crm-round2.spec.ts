// User testing round 2, task D2 (docs/qa/round-2/triage.md): CRM, search, forms and the phone.
// On the desktop: a meeting planned from a deal starts with the deal and its customer, choosing a
// deal fills its customer and a deal of another customer is refused (C top1); "Presupuestos" is
// titled, highlighted and worded as quotations (C11); the palette asks before leaving a half
// filled form (C14); a company's people show phone and e-mail, "New" comes back to the company and
// the person links to it (C05); a stock count is undone from its row (P02). On a 390 px phone
// (@mobile): an overdue call shows "Vencida", its contact and a tel: button (L05); a typed date
// says its format and a picked day starts at 09:00 (C09); a toast never covers an open dialog.
import { expect, test, type Page } from "@playwright/test";
import postgres from "postgres";

import es from "../messages/es.json";
import crmEs from "../modules/crm/i18n/es.json";
import invEs from "../modules/inventory/i18n/es.json";
import salesEs from "../modules/sales/i18n/es.json";

import { closeHelpers, demoUser, field, signIn } from "./helpers/auth";
import { closeCrmDb, removeCrmRows } from "./helpers/crm";
import { requireEnv } from "./helpers/env";
import { closeInventoryDb, removeInventoryRows, seedProduct } from "./helpers/inventory";
import {
  closeSalesDb,
  removeSalesRows,
  seedCustomer,
  seedDraftOrder,
  seedSaleProduct,
} from "./helpers/sales";
import { runTag } from "./helpers/users";

const v = es.views;
const tag = runTag();
const fill = (text: string, values: Record<string, string>) =>
  Object.entries(values).reduce((out, [name, value]) => out.replace(`{${name}}`, value), text);

/** A relation picker (a combobox) by its field label. */
const picker = (page: Page, label: string) =>
  page.getByRole("combobox", { name: new RegExp(`^${label}\\s*\\*?$`) }).filter({ visible: true });

/** Chooses an option of a choice field (a select) by the field's label. */
async function chooseKind(page: Page, label: string, option: string): Promise<void> {
  await page
    .getByRole("combobox", { name: new RegExp(`^${label}`) })
    .filter({ visible: true })
    .click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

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

/** A deal of `contactId` in the first stage (a system write); its id. */
async function seedDealOf(contactId: string, title: string): Promise<string> {
  return systemSql(async (tx) => {
    const [row] = await tx<{ id: string }[]>`
      insert into app.crm_deals (title, contact_id, stage_id, expected_value)
      values (${title}, ${contactId}::uuid, '6a1f0000-0000-4000-8000-000000000001'::uuid, 875050)
      returning id::text
    `;
    return (row as { id: string }).id;
  });
}

test.afterAll(async () => {
  // Activities and deals first: the run's customers carry both.
  await systemSql(async (sql) => {
    await sql`delete from app.crm_activities where contact_id in
      (select id from app.crm_contacts where name like ${`%${tag}%`})`;
    await sql`delete from app.crm_deals where contact_id in
      (select id from app.crm_contacts where name like ${`%${tag}%`})`;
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

  test("a meeting from a deal is for the deal's customer, never another one (C top1)", async ({
    page,
  }) => {
    const mine = await seedCustomer(`${tag} Reformas Turianova S.L.`, "B97854129");
    const other = await seedCustomer(`${tag} Reformas Turia S.L.`, "B46000017");
    const deal = await seedDealOf(mine, `${tag} Reforma de cocinas 2027`);
    await seedDealOf(other, `${tag} Suministro para obra`);
    await signIn(page, demoUser("sales"));

    // From the deal: the deal and its customer are preset, only its customer's deals offered.
    await page.goto(`/crm/deals/${deal}?tab=activities`);
    await page.getByRole("link", { name: v.list.new }).click();
    await expect(picker(page, crmEs.activity.fields.contact)).toHaveValue(
      `${tag} Reformas Turianova S.L.`,
    );
    await expect(picker(page, crmEs.activity.fields.deal)).toHaveValue(
      `${tag} Reforma de cocinas 2027`,
    );
    await picker(page, crmEs.activity.fields.deal).click();
    await expect(page.getByRole("option", { name: `${tag} Suministro para obra` })).toHaveCount(0);
    await page.keyboard.press("Escape");

    await chooseKind(page, crmEs.activity.fields.kind, crmEs.activity.kinds.meeting);
    // Another customer with almost the same name: refused under the deal, nothing saved.
    const contact = picker(page, crmEs.activity.fields.contact);
    await contact.fill(`${tag} reformas turia s.l.`);
    await page.getByRole("option", { name: `${tag} Reformas Turia S.L.`, exact: true }).click();
    await field(page, crmEs.activity.fields.title).fill(`${tag} Visita a obra`);
    await field(page, crmEs.activity.fields.due_at).fill("03/12/2026 10:30");
    await page.getByRole("button", { name: v.form.save }).click();
    await expect(page.getByText(crmEs.errors.dealOtherContact).first()).toBeVisible();
    await expect(page).toHaveURL(/\/crm\/activities\/new/);

    // A new activity: choosing the deal first fills its customer.
    await page.goto("/crm/activities/new");
    await chooseKind(page, crmEs.activity.fields.kind, crmEs.activity.kinds.call);
    const dealPicker = picker(page, crmEs.activity.fields.deal);
    await dealPicker.fill(`${tag} reforma de cocinas`);
    await page.getByRole("option", { name: `${tag} Reforma de cocinas 2027` }).click();
    await expect(picker(page, crmEs.activity.fields.contact)).toHaveValue(
      `${tag} Reformas Turianova S.L.`,
    );
    await field(page, crmEs.activity.fields.title).fill(`${tag} Llamar a Vicent`);
    await field(page, crmEs.activity.fields.due_at).fill("04/12/2026 11:30");
    await page.getByRole("button", { name: v.form.save }).click();
    await expect(
      page.getByRole("heading", { level: 1, name: `${tag} Llamar a Vicent` }),
    ).toBeVisible();
  });

  test("Presupuestos is titled, highlighted and worded as quotations (C11)", async ({ page }) => {
    const customer = await seedCustomer(`${tag} Colegio Santa Bárbara`, "F46000019");
    const product = await seedSaleProduct(`${tag} Clavos de acero 50 mm`, {
      price: 560,
      tax: "iva21",
      stock: 10,
    });
    const { orderId } = await seedDraftOrder(customer, {
      productId: product,
      description: `${tag} Clavos`,
      quantity: "2",
      price: 560,
    });
    await signIn(page, demoUser("sales"));
    await page.goto("/");
    const nav = page.getByRole("navigation", { name: es.shell.nav.label });
    await nav.getByRole("link", { name: salesEs.menu.quotations }).click();
    await expect(
      page.getByRole("heading", { level: 1, name: salesEs.menu.quotations }),
    ).toBeVisible();
    await expect(nav.getByRole("link", { name: salesEs.menu.quotations })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(nav.getByRole("link", { name: salesEs.menu.orders })).not.toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(
      page
        .getByRole("navigation", { name: es.shell.breadcrumbs })
        .getByText(salesEs.menu.quotations),
    ).toBeVisible();
    await page.getByRole("link", { name: salesEs.palette.newQuotation }).click();
    await expect(
      page.getByRole("heading", { level: 1, name: salesEs.palette.newQuotation }),
    ).toBeVisible();

    // A draft's cancel says "presupuesto".
    await page.goto(`/sales/orders/${orderId}`);
    await page.getByRole("button", { name: salesEs.status.cancelQuotation }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("heading")).toHaveText(/presupuesto/);
    await expect(
      dialog.getByRole("button", { name: salesEs.status.cancelQuotation }),
    ).toBeVisible();
    await dialog.getByRole("button", { name: salesEs.status.back }).click();
  });

  test("the palette asks before leaving a half-filled form (C14)", async ({ page }) => {
    await signIn(page, demoUser("sales"));
    await page.goto("/crm/contacts/new");
    await chooseKind(page, crmEs.contact.fields.kind, crmEs.contact.kinds.person);
    await field(page, crmEs.contact.fields.name).fill(`${tag} Ferran Puig`);
    let asked = "";
    page.once("dialog", (dialog) => {
      asked = dialog.message();
      void dialog.dismiss();
    });
    await page.keyboard.press("Control+k");
    const palette = page.getByRole("dialog", { name: es.shell.palette.title });
    await palette.getByRole("combobox").fill("Facturas");
    await palette
      .getByRole("option", { name: /Facturas/ })
      .first()
      .click();
    await expect.poll(() => asked).toBe(v.form.leave);
    await expect(page).toHaveURL(/\/crm\/contacts\/new/);
    await page.keyboard.press("Escape");
    await expect(field(page, crmEs.contact.fields.name)).toHaveValue(`${tag} Ferran Puig`);

    // Confirming leaves.
    page.once("dialog", (dialog) => void dialog.accept());
    await page.keyboard.press("Control+k");
    await palette.getByRole("combobox").fill("Facturas");
    await palette
      .getByRole("option", { name: /Facturas/ })
      .first()
      .click();
    await expect(page).toHaveURL(/\/invoicing\/invoices/);
  });

  test("a company's people: phone and e-mail, back to the company, a link to it (C05)", async ({
    page,
  }) => {
    const company = await seedCustomer(`${tag} Reformas Llorens S.L.`, "B46000027");
    await signIn(page, demoUser("sales"));
    await page.goto(`/crm/contacts/${company}?tab=people`);
    await page.getByRole("link", { name: v.list.new }).click();
    await field(page, crmEs.contact.fields.name).fill(`${tag} Vicent Llorens Ferrer`);
    await field(page, crmEs.contact.fields.phones).fill("+34 600 000 414");
    await page.getByRole("button", { name: v.form.save }).click();

    // Back on the company's People tab, the person with the phone.
    await expect(page).toHaveURL(new RegExp(`/crm/contacts/${company}\\?tab=people`));
    const row = page.getByRole("listitem").filter({ hasText: `${tag} Vicent Llorens Ferrer` });
    await expect(row).toContainText("+34 600 000 414");

    // The person's page leads back to the company.
    await row.getByRole("link", { name: `${tag} Vicent Llorens Ferrer` }).click();
    const back = page.getByRole("link", {
      name: fill(crmEs.links.company, { company: `${tag} Reformas Llorens S.L.` }),
    });
    await expect(back).toBeVisible();
    await back.click();
    await expect(
      page.getByRole("heading", { level: 1, name: `${tag} Reformas Llorens S.L.` }),
    ).toBeVisible();
  });

  test("a stock count is undone from its row on the Stock tab (P02)", async ({ page }) => {
    const id = await seedProduct(`${tag} Escuadras de refuerzo`, { stock: 22 });
    await signIn(page, demoUser("warehouse"));
    await page.goto(`/inventory/products/${id}?tab=stock`);
    await page.getByRole("button", { name: invEs.adjust.open }).click();
    const adjust = page.getByRole("dialog", { name: invEs.adjust.title });
    await adjust.getByRole("radio", { name: invEs.adjust.modes.set }).check();
    await adjust.getByLabel(invEs.adjust.quantitySet).fill("12");
    await adjust.getByLabel(invEs.adjust.reason).fill("Recuento mensual pasillo 2");
    await adjust.getByRole("button", { name: invEs.adjust.confirm }).click();
    await expect(adjust).toBeHidden();

    const undo = page.getByRole("button", {
      name: fill(invEs.move.undoTitle, { reason: "Recuento mensual pasillo 2" }),
    });
    await undo.click();
    const dialog = page.getByRole("dialog", { name: v.undo.title });
    // Only an opposite move is added: no "overwrites later changes" warning.
    await expect(dialog.getByText(v.undo.overwriteWarning)).toHaveCount(0);
    await dialog.getByRole("button", { name: /Deshacer/ }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByTestId("stock-onHand")).toContainText("22");
    // Undone: no second undo offered.
    await expect(undo).toHaveCount(0);
  });
});

test.describe("on a 390 px phone @mobile", () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test.describe.configure({ timeout: 120_000 });
  test.skip(({ isMobile }) => !isMobile, "the phone pass (mobile project)");

  test("an overdue call shows Vencida, its contact and a tel: button (L05)", async ({ page }) => {
    const customer = await seedCustomer(`${tag} Ana Martínez Soler`, "12345678Z");
    await systemSql(
      (tx) => tx`update app.crm_contacts set phones = array['+34 600 000 104']
        where id = ${customer}::uuid`,
    );
    const [activity] = await systemSql(
      (tx) => tx<{ id: string }[]>`
        insert into app.crm_activities (kind, title, due_at, assigned_to, contact_id)
        select 'call', ${`${tag} Llamar a Ana`}, now() - interval '1 day', u.id, ${customer}::uuid
        from auth.users u where lower(u.email) = lower(${demoUser("sales").email})
        returning id::text
      `,
    );
    await signIn(page, demoUser("sales"));
    await page.goto(`/crm/activities/${activity?.id}`);
    await expect(page.getByText(crmEs.activity.overdue).first()).toBeVisible();
    await expect(page.getByRole("link", { name: `${tag} Ana Martínez Soler` })).toBeVisible();
    await expect(page.locator('a[href="tel:+34600000104"]')).toBeVisible();

    // The list of all activities marks it too.
    await page.goto(`/crm/activities?q=${encodeURIComponent(`${tag} llamar ana`)}`);
    await expect(page.getByText(crmEs.activity.overdue).filter({ visible: true })).toBeVisible();
  });

  test("a typed date says its format; a picked day starts at 09:00 (C09)", async ({ page }) => {
    await signIn(page, demoUser("sales"));
    await page.goto("/crm/activities/new");
    const due = field(page, crmEs.activity.fields.due_at);
    await due.fill("051220260945");
    await due.blur();
    await expect(page.getByText(es.validation.invalidDateTime)).toBeVisible();
    await due.fill("");
    await page
      .getByRole("button", {
        name: fill(v.datePicker.open, { field: crmEs.activity.fields.due_at }),
      })
      .click();
    await page.getByRole("grid").getByRole("button").filter({ hasText: /^15$/ }).first().click();
    await page.getByRole("button", { name: v.datePicker.done }).click();
    await expect(due).toHaveValue(/ 09:00$/);
  });

  test("a toast never covers an open dialog", async ({ page }) => {
    await signIn(page, demoUser("admin"));
    await page.goto("/crm/contacts/new");
    await chooseKind(page, crmEs.contact.fields.kind, crmEs.contact.kinds.company);
    await field(page, crmEs.contact.fields.name).fill(`${tag} Ferretería del Puerto`);
    await page.getByRole("button", { name: v.form.save }).click();
    // The new record's page, with the "created" toast and its Undo.
    await expect(page.locator('[data-slot="toast"]').first()).toBeVisible();
    await page.getByRole("button", { name: v.delete.more }).click();
    await page.getByRole("menuitem", { name: v.delete.action }).click();
    const dialog = page.getByRole("dialog", {
      name: fill(v.delete.title, { title: `${tag} Ferretería del Puerto` }),
    });
    // Its buttons take the tap: nothing lies on top of them.
    await dialog.getByRole("button", { name: v.delete.cancel }).click({ trial: true });
    await dialog.getByRole("button", { name: v.delete.confirm }).click({ trial: true });
    await dialog.getByRole("button", { name: v.delete.cancel }).click();
  });
});
