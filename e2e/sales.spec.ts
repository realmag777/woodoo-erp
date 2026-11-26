// Module sales, stage 5a (docs/briefs/05-module-sales.md, the 5a part; DIRECTRICES 5.2, 8.2, 9.1,
// 14.1, 14.2): as the salesperson, create a quotation for a CRM customer, add three lines in the
// lines editor — a product at 21 %, one at 10 %, a free-text line with a discount whose text holds
// markup — and check the totals per tax rate; wrong input (quantity 0, discount 120 %) gets the
// localized errors; mark it as sent, confirm it (the preview shows the stock impact, below zero
// flagged) and see the stock reserved; the lines are then locked; cancel it and the stock is
// released. The order is found on the customer's "Pedidos" tab, in the list's status filter and in
// the command palette by its number. The readonly role sees orders but cannot create one. Desktop
// only (full flows); the phone and tablet pass is in layout-smoke.spec.ts. Every record carries
// this run's tag and is removed afterwards.
import { expect, test, type Page } from "@playwright/test";

import es from "../messages/es.json";
import salesEs from "../modules/sales/i18n/es.json";

import { closeHelpers, demoUser, field, signIn } from "./helpers/auth";
import {
  closeSalesDb,
  orderOf,
  removeSalesRows,
  reservedOf,
  seedCustomer,
  seedSaleProduct,
} from "./helpers/sales";
import { runTag } from "./helpers/users";

const v = es.views;
const o = salesEs.order;
const l = salesEs.lines;
const st = salesEs.status;
const tag = runTag();

const money = (cents: number) =>
  new Intl.NumberFormat("es-ES", { style: "currency", currency: "EUR" }).format(cents / 100);
const fill = (text: string, values: Record<string, string | number>) =>
  Object.entries(values).reduce(
    (out, [name, value]) => out.replace(`{${name}}`, String(value)),
    text,
  );
const palette = (page: Page) => page.getByRole("dialog", { name: es.shell.palette.title });

async function noHorizontalScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

/** Picks an option of a select by its field label. */
async function choose(page: Page, label: string, option: string): Promise<void> {
  await page
    .getByRole("combobox", { name: new RegExp(`^${label}`) })
    .filter({ visible: true })
    .click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

/** Opens the line dialog ("Add line") and fills it; `product` is searched by its name. */
async function addLine(
  page: Page,
  values: {
    product?: string;
    description?: string;
    quantity: string;
    price?: string;
    discount?: string;
  },
): Promise<void> {
  await page.getByRole("button", { name: l.add }).click();
  const dialog = page.getByRole("dialog", { name: l.addTitle });
  await expect(dialog).toBeVisible();
  if (values.product) {
    await dialog.getByRole("combobox", { name: l.product }).fill(values.product);
    await dialog.getByRole("option", { name: new RegExp(values.product) }).click();
    await expect(dialog.getByTestId("line-product")).toHaveText(values.product);
  }
  if (values.description !== undefined) {
    await field(page, l.description).fill(values.description);
  }
  await field(page, l.quantity).fill(values.quantity);
  if (values.price !== undefined) await field(page, l.unitPrice).fill(values.price);
  if (values.discount !== undefined) await field(page, l.discountPercent).fill(values.discount);
  await dialog.getByRole("button", { name: l.save }).click();
}

test.afterAll(async () => {
  await removeSalesRows(tag);
  await closeSalesDb();
  await closeHelpers();
});

test.describe("as the salesperson", () => {
  test.describe.configure({ timeout: 240_000 });

  test("quotation with three lines → sent → confirmed (stock impact) → cancelled", async ({
    page,
  }) => {
    test.skip((page.viewportSize()?.width ?? 1280) < 1024, "the full flow runs on the desktop");
    const customer = `${tag} Reformas Turia S.L.`;
    const taxId = "B46765432";
    await seedCustomer(customer, taxId);
    const hammer = `${tag} Martillo`;
    const seeds = `${tag} Semillas`;
    const hammerId = await seedSaleProduct(hammer, { price: 1495, tax: "iva21", stock: 3 });
    const seedsId = await seedSaleProduct(seeds, { price: 990, tax: "iva10", stock: 10 });

    await signIn(page, demoUser("sales"));
    // A new quotation from the command palette.
    await page.keyboard.press("Control+k");
    await page
      .getByRole("combobox", { name: es.shell.palette.input })
      .fill(salesEs.palette.newQuotation);
    await palette(page).getByRole("option", { name: salesEs.palette.newQuotation }).click();
    await expect(
      page.getByRole("heading", { level: 1, name: fill(v.create.title, { model: o.singular }) }),
    ).toBeVisible();
    await choose(page, o.fields.customer, customer);
    await page.getByRole("button", { name: v.form.save }).filter({ visible: true }).click();
    await expect(page).toHaveURL(/\/sales\/orders\/[0-9a-f-]{36}/, { timeout: 15_000 });
    const orderId = new URL(page.url()).pathname.split("/").pop() as string;
    const number = (await orderOf(orderId))?.number as string;
    expect(number).toMatch(/^P\d{4}-\d{4,}$/);
    await expect(page.getByRole("heading", { level: 1, name: number })).toBeVisible();
    const statusBar = page.getByTestId("order-status-bar");
    await expect(statusBar.locator("[aria-current='step']")).toHaveText(o.statuses.draft);

    // The lines editor.
    await page
      .getByRole("navigation", { name: v.record.tabs })
      .getByRole("link", { name: salesEs.tabs.lines })
      .click();
    await expect(page.getByRole("heading", { level: 2, name: l.title })).toBeVisible();
    await expect(page.getByText(l.empty)).toBeVisible();

    await addLine(page, { product: hammer, quantity: "5" });
    await expect(page.locator("tr[data-line]")).toHaveCount(1);
    await addLine(page, { product: seeds, quantity: "2" });
    await expect(page.locator("tr[data-line]")).toHaveCount(2);
    const markup = "<script>alert(1)</script> Montaje";
    await addLine(page, { description: markup, quantity: "1", price: "100,00", discount: "10" });
    await expect(page.locator("tr[data-line]")).toHaveCount(3);
    // Markup in a description is shown as typed, never run.
    await expect(page.getByRole("cell", { name: markup })).toBeVisible();

    // Totals per rate: 21 % → 74,75 + 90,00 = 164,75 (tax 15,70 + 18,90); 10 % → 19,80 (1,98).
    await expect(page.locator("[data-total='base-iva21:2100']")).toHaveText(money(16_475));
    await expect(page.locator("[data-total='tax-iva21:2100']")).toHaveText(money(3_460));
    await expect(page.locator("[data-total='base-iva10:1000']")).toHaveText(money(1_980));
    await expect(page.locator("[data-total='tax-iva10:1000']")).toHaveText(money(198));
    await expect(page.locator("[data-total='untaxed']")).toHaveText(money(18_455));
    await expect(page.locator("[data-total='tax']")).toHaveText(money(3_658));
    await expect(page.locator("[data-total='total']")).toHaveText(money(22_113));

    // Wrong input: the localized errors under their fields; nothing is added.
    await addLine(page, { description: "Error", quantity: "0", price: "1", discount: "120" });
    const dialog = page.getByRole("dialog", { name: l.addTitle });
    await expect(dialog.getByText(salesEs.errors.quantity)).toBeVisible();
    await expect(dialog.getByText(salesEs.errors.discount)).toBeVisible();
    await expect(field(page, l.quantity)).toHaveAttribute("aria-invalid", "true");
    await dialog.getByRole("button", { name: l.cancel }).click();
    await expect(dialog).toBeHidden();
    await expect(page.locator("tr[data-line]")).toHaveCount(3);

    // Mark as sent.
    await page.getByRole("button", { name: st.markSent }).click();
    await expect(statusBar.locator("[aria-current='step']")).toHaveText(o.statuses.sent);
    expect((await orderOf(orderId))?.status).toBe("sent");

    // Confirm: the preview shows the stock impact, the hammer below zero (3 → −2), flagged.
    await page.getByRole("button", { name: st.confirm, exact: true }).click();
    const confirm = page.getByRole("dialog", { name: fill(st.confirmTitle, { order: number }) });
    await expect(confirm).toBeVisible();
    const impact = confirm.getByTestId("confirm-stock");
    await expect(impact.getByRole("listitem")).toHaveCount(2);
    const negative = impact.locator("[data-negative]");
    await expect(negative).toHaveCount(1);
    await expect(negative).toContainText(hammer);
    await expect(negative).toContainText("3 → -2");
    expect(await reservedOf(hammerId)).toBe("0.000");
    await confirm.getByRole("button", { name: st.confirmApply }).click();
    await expect(confirm).toBeHidden();
    await expect(statusBar.locator("[aria-current='step']")).toHaveText(o.statuses.confirmed);
    await expect.poll(() => reservedOf(hammerId)).toBe("5.000");
    expect(await reservedOf(seedsId)).toBe("2.000");
    // The lines are locked now.
    await expect(page.getByText(l.locked)).toBeVisible();
    await expect(page.getByRole("button", { name: l.add })).toHaveCount(0);
    await noHorizontalScroll(page);

    // The customer's "Pedidos" tab and the palette find the order.
    await page.goto(`/crm/contacts?q=${encodeURIComponent(customer)}`);
    await page.getByRole("link", { name: customer }).filter({ visible: true }).first().click();
    await page
      .getByRole("navigation", { name: v.record.tabs })
      .getByRole("link", { name: salesEs.tabs.orders })
      .click();
    await expect(page.getByRole("link", { name: number }).filter({ visible: true })).toBeVisible();
    await page.keyboard.press("Control+k");
    await page.getByRole("combobox", { name: es.shell.palette.input }).fill(number);
    await palette(page)
      .getByRole("option", { name: new RegExp(number) })
      .first()
      .click();
    await expect(page.getByRole("heading", { level: 1, name: number })).toBeVisible();

    // The list's status filter shows it among the confirmed.
    await page.goto(`/sales/orders?f[status][in]=confirmed&q=${encodeURIComponent(number)}`);
    await expect(page.getByRole("link", { name: number }).filter({ visible: true })).toBeVisible();
    await page.goto(`/sales/orders?f[status][in]=draft&q=${encodeURIComponent(number)}`);
    await expect(page.getByRole("link", { name: number }).filter({ visible: true })).toHaveCount(0);

    // Cancel: asks first, then releases the stock.
    await page.goto(`/sales/orders/${orderId}`);
    await page.getByRole("button", { name: st.cancel }).click();
    const cancel = page.getByRole("dialog", { name: fill(st.cancelTitle, { order: number }) });
    await expect(cancel.getByText(st.cancelTextConfirmed)).toBeVisible();
    await cancel.getByRole("button", { name: st.cancelApply }).click();
    await expect(cancel).toBeHidden();
    await expect.poll(async () => (await orderOf(orderId))?.status).toBe("cancelled");
    await expect.poll(() => reservedOf(hammerId)).toBe("0.000");
    expect(await reservedOf(seedsId)).toBe("0.000");
    await expect(page.getByTestId("order-status-bar")).toHaveCount(0);
  });
});

test.describe("as the readonly role", () => {
  test("sees orders but cannot create one", async ({ page }) => {
    test.skip((page.viewportSize()?.width ?? 1280) < 1024, "one screen size is enough here");
    await signIn(page, demoUser("readonly"));
    await page.goto("/sales/orders");
    await expect(page.getByRole("heading", { level: 1, name: o.plural })).toBeVisible();
    await expect(page.getByRole("link", { name: v.list.new })).toHaveCount(0);
    await page.goto("/sales/orders/new");
    await expect(page.getByRole("alert").filter({ hasText: v.denied.title })).toBeVisible();
    await expect(page.getByRole("button", { name: v.form.save })).toHaveCount(0);
  });
});
