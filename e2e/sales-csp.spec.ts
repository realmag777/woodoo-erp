// No CSP violation, console error or failed request on the sales pages (DIRECTRICES 14.7,
// docs/design.md 4.2): the `prod` project runs this against a production build, where styles need
// the nonce. As the salesperson, on a seeded quotation (nothing is changed): the orders list, the
// order's page with its status bar, the Lines tab with the line dialog and its product search, the
// preview of "Confirm" with the stock impact (closed without confirming), and the customer's
// "Pedidos" tab, and the delivery notes' pages and dialogs.
import { expect, test, type Page } from "@playwright/test";

import es from "../messages/es.json";
import salesEs from "../modules/sales/i18n/es.json";

import { closeHelpers, demoUser, signIn } from "./helpers/auth";
import { seeded } from "./helpers/crm";
import { closeSalesDb, numberOf, seededDeliveries, seededOrders } from "./helpers/sales";

const l = salesEs.lines;
const st = salesEs.status;
const d = salesEs.deliveries;

async function watch(page: Page): Promise<string[]> {
  const problems: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") problems.push(message.text());
  });
  page.on("pageerror", (error) => problems.push(error.message));
  page.on("response", (response) => {
    if (response.status() >= 400) problems.push(`${response.status()} ${response.url()}`);
  });
  await page.exposeFunction("__reportCsp", (text: string) => problems.push(text));
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (event) => {
      (window as unknown as { __reportCsp: (text: string) => void }).__reportCsp(
        `CSP violation: ${event.violatedDirective} ${event.blockedURI}`,
      );
    });
  });
  return problems;
}

test.afterAll(async () => {
  await closeSalesDb();
  await closeHelpers();
});

test("the sales pages raise no CSP violation and no console error", async ({ page }) => {
  test.setTimeout(180_000);
  const number = await numberOf(seededOrders.sent);
  const problems = await watch(page);
  await signIn(page, demoUser("sales"));

  await page.goto("/sales/orders");
  await expect(page.getByRole("heading", { level: 1, name: salesEs.order.plural })).toBeVisible();

  await page.goto(`/sales/orders/${seededOrders.sent}?tab=lines`);
  await expect(page.getByRole("heading", { level: 1, name: number })).toBeVisible();
  await expect(page.getByTestId("order-status-bar")).toBeVisible();
  await page.getByRole("button", { name: l.add }).click();
  const dialog = page.getByRole("dialog", { name: l.addTitle });
  await dialog.getByRole("combobox", { name: l.product }).fill("Martillo");
  await expect(dialog.getByRole("option").first()).toBeVisible();
  await dialog.getByRole("button", { name: l.cancel }).click();
  await expect(dialog).toBeHidden();

  await page.getByRole("button", { name: st.confirm, exact: true }).click();
  const confirm = page.getByRole("dialog", { name: st.confirmTitle.replace("{order}", number) });
  await expect(confirm.getByTestId("confirm-stock")).toBeVisible();
  await confirm.getByRole("button", { name: st.back }).click();
  await expect(confirm).toBeHidden();

  await page.goto(`/crm/contacts/${seeded.company}?tab=orders`);
  await expect(
    page
      .getByRole("navigation", { name: es.views.record.tabs })
      .getByText(salesEs.tabs.orders, { exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: number }).filter({ visible: true })).toBeVisible();

  // Delivery notes: the "Create delivery note" dialog of a partially delivered order (closed),
  // a draft note's lines and its "Validate" question (answered "Back"), the list.
  await page.goto(`/sales/orders/${seededOrders.partial}?tab=deliveries`);
  await page.getByRole("button", { name: d.create }).click();
  const create = page.getByRole("dialog", { name: d.createTitle });
  await expect(create).toBeVisible();
  await create.getByRole("button", { name: d.back }).click();
  await expect(create).toBeHidden();
  await page.goto(`/sales/deliveries/${seededDeliveries.draft}?tab=lines`);
  await expect(page.locator("tr[data-delivery-line]")).toHaveCount(1);
  await page.getByRole("button", { name: d.validate, exact: true }).click();
  const validate = page.getByRole("dialog").filter({ hasText: d.validateApply });
  await validate.getByRole("button", { name: d.back }).click();
  await expect(validate).toBeHidden();
  await page.goto("/sales/deliveries");
  await expect(
    page.getByRole("heading", { level: 1, name: salesEs.delivery.plural }),
  ).toBeVisible();

  expect(problems).toEqual([]);
});
