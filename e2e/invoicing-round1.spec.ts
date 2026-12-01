// User-testing round 1, task A (docs/qa/round-1/triage.md), desktop flows: an invoice from a
// partly delivered order bills what was delivered (J01) and the order's lines show delivered and
// invoiced quantities; a partly paid invoice reads "Pagada parcialmente" (J02); a paid invoice
// rectified afterwards reads "A devolver al cliente" and the refund settles it (J03); a confirmed
// order's header is read-only (C02). Every record carries this run's tag and is removed afterwards.
import { expect, test, type Page } from "@playwright/test";

import es from "../messages/es.json";
import invEs from "../modules/invoicing/i18n/es.json";
import salesEs from "../modules/sales/i18n/es.json";

import { closeHelpers, demoUser, signIn } from "./helpers/auth";
import {
  closeInvoicingDb,
  removeInvoicingRows,
  seedConfirmedOrder,
  seedIssuedInvoice,
  seedPartlyDeliveredOrder,
  stateOf,
} from "./helpers/invoicing";
import { closeSalesDb, removeSalesRows, seedCustomer } from "./helpers/sales";
import { runTag } from "./helpers/users";

const v = es.views;
const tag = runTag();

const money = (cents: number) =>
  new Intl.NumberFormat("es-ES", {
    style: "currency",
    currency: "EUR",
    useGrouping: "always",
  }).format(cents / 100);
const fill = (text: string, values: Record<string, string | number>) =>
  Object.entries(values).reduce(
    (out, [name, value]) => out.replace(`{${name}}`, String(value)),
    text,
  );
const tabs = (page: Page) => page.getByRole("navigation", { name: v.record.tabs });
const badge = (page: Page, state: string) =>
  page.getByRole("article").getByText(state, { exact: true }).first();

test.afterAll(async () => {
  await removeInvoicingRows(tag);
  await removeSalesRows(tag);
  await closeInvoicingDb();
  await closeSalesDb();
  await closeHelpers();
});

test.describe("round 1, money and documents", () => {
  test.describe.configure({ timeout: 180_000 });

  test.beforeEach(({ page }) => {
    test.skip((page.viewportSize()?.width ?? 1280) < 1024, "the full flows run on the desktop");
  });

  test("invoices what a partly delivered order delivered (J01)", async ({ page }) => {
    const customerId = await seedCustomer(`${tag} Instalaciones Sagunto S.L.`, "B46765432");
    // 4 pliers at 9,90 € and a screwdriver at 64,90 €; 2 pliers delivered.
    const orderId = await seedPartlyDeliveredOrder(
      customerId,
      [
        {
          description: "Alicate universal 180 mm",
          quantity: "4",
          price: 990,
          rate: "iva21",
          rateBp: 2100,
          net: 3_960,
          tax: 832,
        },
        {
          description: "Destornillador inalámbrico",
          quantity: "1",
          price: 6_490,
          rate: "iva21",
          rateBp: 2100,
          net: 6_490,
          tax: 1_363,
        },
      ],
      ["2", "0"],
    );
    await signIn(page, demoUser("manager"));
    await page.goto(`/sales/orders/${orderId}?tab=lines`);
    const delivered = page.locator("td[data-cell='delivered']");
    const invoiced = page.locator("td[data-cell='invoiced']");
    await expect(page.getByRole("columnheader", { name: salesEs.lines.delivered })).toBeVisible();
    await expect(delivered).toHaveText(["2", "0"]);
    await expect(invoiced).toHaveText(["0", "0"]);

    await page.getByRole("button", { name: invEs.fromOrder.create }).click();
    // The confirmation: the delivered part only, and its total (round 2, C02).
    const create = page.getByRole("dialog", { name: invEs.fromOrder.confirmTitle });
    await expect(create.getByText(invEs.fromOrder.confirmDelivered)).toBeVisible();
    await expect(create.getByTestId("invoice-nothing-delivered")).toHaveCount(0);
    await expect(create.getByTestId("invoice-confirm-lines")).toHaveText(
      /Alicate universal 180 mm/,
    );
    await expect(create.getByTestId("invoice-confirm-total")).toHaveText(money(2_396));
    await create.getByRole("button", { name: invEs.fromOrder.apply }).click();
    await expect(page).toHaveURL(/\/invoicing\/invoices\/[0-9a-f-]{36}/, { timeout: 15_000 });
    await tabs(page).getByRole("link", { name: invEs.tabs.lines }).click();
    // (Visible rows only: the order page stays in the DOM, hidden, after the client navigation.)
    await expect(page.locator("tr[data-line]:visible")).toHaveCount(1);
    await expect(page.getByRole("cell", { name: "Alicate universal 180 mm" })).toBeVisible();
    // 2 × 9,90 € = 19,80 € + 21 % = 23,96 €.
    await expect(page.locator("[data-total='total']:visible")).toHaveText(money(2_396));

    // Back on the order: the invoice is linked, what is invoiced shows, nothing is left to invoice.
    await page.goto(`/sales/orders/${orderId}?tab=lines`);
    await expect(page.getByTestId("order-invoice")).toHaveCount(1);
    await expect(invoiced).toHaveText(["2", "0"]);
    await expect(page.getByRole("button", { name: invEs.fromOrder.create })).toHaveCount(0);
  });

  test("partly paid, paid, rectified, refund due, refunded (J02, J03)", async ({ page }) => {
    const customerId = await seedCustomer(`${tag} Ana Martínez`, "B46765432");
    // A hammer 7,48 € and a tape 3,00 € at 21 %: 10,48 € + 2,20 € = 12,68 €.
    const invoiceId = await seedIssuedInvoice(customerId, [
      { description: "Martillo de carpintero", quantity: "1", price: 748, net: 748, tax: 157 },
      { description: "Cinta de carrocero", quantity: "1", price: 300, net: 300, tax: 63 },
    ]);
    await signIn(page, demoUser("manager"));
    await page.goto(`/invoicing/invoices/${invoiceId}`);
    await expect(badge(page, invEs.invoice.states.issued)).toBeVisible();
    const number = (await page.getByRole("heading", { level: 1 }).textContent()) ?? "";
    expect(number).toMatch(/^F\d{4}-\d{4,}$/);

    async function register(button: string, title: string, apply: string, amount?: string) {
      await page.getByRole("main").getByRole("button", { name: button }).click();
      const dialog = page.getByRole("dialog", { name: title });
      if (amount) await dialog.getByLabel(invEs.payments.amount).fill(amount);
      await dialog.getByRole("button", { name: apply }).click();
      await expect(dialog).toBeHidden();
    }
    const pay = (amount?: string) =>
      register(invEs.payments.register, invEs.payments.registerTitle, invEs.payments.apply, amount);

    // Part of it: its own state, and the list's state filter finds it.
    await pay("5,00");
    await expect.poll(async () => (await stateOf(invoiceId))?.state).toBe("partly_paid");
    await expect(badge(page, invEs.invoice.states.partly_paid)).toBeVisible();
    await page.goto("/invoicing/invoices?f[state][in]=partly_paid");
    await expect(page.getByRole("link", { name: number, exact: true }).first()).toBeVisible();
    await page.goto(`/invoicing/invoices/${invoiceId}`);
    // The rest (the dialog offers what is still due).
    await pay();
    await expect.poll(async () => (await stateOf(invoiceId))?.state).toBe("paid");
    await expect(badge(page, invEs.invoice.states.paid)).toBeVisible();

    // The customer gives back the hammer: a rectifying invoice of that line only.
    await page.getByRole("button", { name: invEs.rectify.action }).click();
    const rectify = page.getByRole("dialog", {
      name: fill(invEs.rectify.title, { invoice: number }),
    });
    await rectify.getByLabel(new RegExp(invEs.rectify.reason)).fill("Devuelve el martillo");
    await rectify.getByRole("button", { name: invEs.rectify.apply }).click();
    await expect(page).not.toHaveURL(new RegExp(invoiceId), { timeout: 15_000 });
    await tabs(page).getByRole("link", { name: invEs.tabs.lines }).click();
    await expect(page.locator("tr[data-line]:visible")).toHaveCount(2);
    await page.getByRole("button", { name: fill(invEs.lines.removeLine, { n: 2 }) }).click();
    await page
      .getByRole("dialog", { name: invEs.lines.removeTitle })
      .getByRole("button", { name: invEs.lines.remove })
      .click();
    // (Visible rows only: the order page stays in the DOM, hidden, after the client navigation.)
    await expect(page.locator("tr[data-line]:visible")).toHaveCount(1);
    // −7,48 € − 1,57 € = −9,05 €.
    await expect(page.locator("[data-total='total']:visible")).toHaveText(money(-905));
    await page.getByRole("button", { name: invEs.issue.action }).click();
    await page
      .getByRole("dialog", { name: invEs.issue.title })
      .getByRole("button", { name: invEs.issue.apply })
      .click();
    await expect(page.getByRole("heading", { level: 1, name: /^R\d{4}-\d{4,}$/ })).toBeVisible();

    // The original: no negative "pending", but what is to be given back, and a way to record it.
    await page.getByTestId("invoice-rectifies").click();
    await expect(page.getByRole("heading", { level: 1, name: number })).toBeVisible();
    await expect(page.getByTestId("invoice-refund")).toHaveText(
      fill(invEs.payments.refundDue, { amount: money(905) }),
    );
    await expect(badge(page, invEs.invoice.states.refund_due)).toBeVisible();
    // Another (partial) rectification of what is left stays possible (J04).
    await expect(page.getByRole("button", { name: invEs.rectify.action })).toBeVisible();
    await register(
      invEs.payments.refundRegister,
      invEs.payments.refundRegisterTitle,
      invEs.payments.refundApply,
    );
    await expect.poll(async () => (await stateOf(invoiceId))?.due).toBe(0);
    await expect(badge(page, invEs.invoice.states.paid)).toBeVisible();
    await expect(page.getByTestId("invoice-refund")).toHaveCount(0);
    await tabs(page).getByRole("link", { name: invEs.tabs.payments }).click();
    await expect(page.locator("tr[data-payment]:visible")).toHaveCount(3);
    await expect(page.locator("[data-total='due']:visible")).toHaveText(money(0));
  });

  test("a confirmed order's header is read-only (C02)", async ({ page }) => {
    const customerId = await seedCustomer(`${tag} Suministros Benimaclet S.L.`, "B46765432");
    const orderId = await seedConfirmedOrder(customerId, [
      {
        description: "Manguera de riego 25 m",
        quantity: "1",
        price: 2_490,
        rate: "iva21",
        rateBp: 2100,
        net: 2_490,
        tax: 523,
      },
    ]);
    await signIn(page, demoUser("sales"));
    await page.goto(`/sales/orders/${orderId}`);
    await expect(page.getByText(salesEs.locks.header)).toBeVisible();
    await expect(page.getByRole("button", { name: v.form.save })).toHaveCount(0);
    // Its status actions stay.
    await expect(page.getByRole("button", { name: salesEs.status.cancel })).toBeVisible();
  });
});
