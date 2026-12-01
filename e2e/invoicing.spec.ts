// Module invoicing, stage 6a (docs/briefs/06-module-invoicing.md; DIRECTRICES 9.1–9.4, 14.1, 14.2):
// as the manager, from a confirmed order create its invoice (all lines, totals per tax rate), issue
// it after the confirmation (it gets F<year>-NNNN), download its PDF (company and customer tax data,
// totals per rate, no compliance wording); the issued invoice has no edit controls, its lines are
// locked, the order can no longer be cancelled and links to it, and the palette finds it by number.
// Stage 6b: paid in two parts (issued after the first, paid after the second; more than what is due
// is refused), the dashboard widgets match the database, and a rectifying invoice for the whole of
// it — issued in series R — leaves the original cancelled (with its money to give back).
// The sales person sees drafts but cannot issue. Desktop only (full flows); the phone and tablet
// pass is in layout-smoke.spec.ts. Every record carries this run's tag and is removed afterwards.
import { readFile } from "node:fs/promises";

import { expect, test, type Page } from "@playwright/test";

import es from "../messages/es.json";
import invEs from "../modules/invoicing/i18n/es.json";
import salesEs from "../modules/sales/i18n/es.json";

import { closeHelpers, demoUser, signIn } from "./helpers/auth";
import {
  closeInvoicingDb,
  invoiceOf,
  removeInvoicingRows,
  seedConfirmedOrder,
  seededInvoices,
  stateOf,
  widgetFigures,
} from "./helpers/invoicing";
import { closeSalesDb, orderOf, removeSalesRows, seedCustomer } from "./helpers/sales";
import { runTag } from "./helpers/users";
import { pdfText } from "../tests/helpers/pdf-text";

const v = es.views;
const l = invEs.lines;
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
const palette = (page: Page) => page.getByRole("dialog", { name: es.shell.palette.title });
const tabs = (page: Page) => page.getByRole("navigation", { name: v.record.tabs });

async function noHorizontalScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

test.afterAll(async () => {
  await removeInvoicingRows(tag);
  await removeSalesRows(tag);
  await closeInvoicingDb();
  await closeSalesDb();
  await closeHelpers();
});

test.describe("as the manager", () => {
  test.describe.configure({ timeout: 180_000 });

  test("order → invoice → issue → PDF → payments → paid → rectified; the invoice and order locked", async ({
    page,
  }) => {
    test.skip((page.viewportSize()?.width ?? 1280) < 1024, "the full flow runs on the desktop");
    const customer = `${tag} Carpintería Turia S.L.`;
    const taxId = "B46765432";
    const customerId = await seedCustomer(customer, taxId);
    // 21 %: 3 × 24,99 = 74,97 (15,74); 10 %: 2 × 12,50 = 25,00 (2,50). Total 118,21.
    const orderId = await seedConfirmedOrder(customerId, [
      {
        description: `${tag} Tablero de pino`,
        quantity: "3",
        price: 2_499,
        rate: "iva21",
        rateBp: 2100,
        net: 7_497,
        tax: 1_574,
      },
      {
        description: "Abono orgánico <b>25 kg</b>",
        quantity: "2",
        price: 1_250,
        rate: "iva10",
        rateBp: 1000,
        net: 2_500,
        tax: 250,
      },
    ]);
    const orderNumber = (await orderOf(orderId))?.number as string;

    await signIn(page, demoUser("manager"));
    await page.goto(`/sales/orders/${orderId}`);
    await page.getByRole("button", { name: invEs.fromOrder.create }).click();
    // The confirmation says what it bills: nothing delivered yet, so all of the order (C02).
    const create = page.getByRole("dialog", { name: invEs.fromOrder.confirmTitle });
    await expect(create.getByTestId("invoice-nothing-delivered")).toHaveText(
      invEs.fromOrder.nothingDelivered,
    );
    await expect(create.getByTestId("invoice-confirm-lines").getByRole("listitem")).toHaveCount(2);
    await expect(create.getByTestId("invoice-confirm-total")).toHaveText(money(11_821));
    await create.getByRole("button", { name: invEs.fromOrder.apply }).click();
    await expect(page).toHaveURL(/\/invoicing\/invoices\/[0-9a-f-]{36}/, { timeout: 15_000 });
    const invoiceId = new URL(page.url()).pathname.split("/").pop() as string;
    expect(await invoiceOf(invoiceId)).toEqual({
      status: "draft",
      number: null,
      order_id: orderId,
    });
    // A draft: a provisional reference, no number yet.
    await expect(page.getByRole("heading", { level: 1, name: /^#[0-9A-F]{8}$/ })).toBeVisible();

    // Its lines and totals per rate are the order's.
    await tabs(page).getByRole("link", { name: invEs.tabs.lines }).click();
    await expect(page.getByRole("heading", { level: 2, name: l.title })).toBeVisible();
    await expect(page.locator("tr[data-line]")).toHaveCount(2);
    await expect(page.getByRole("cell", { name: "Abono orgánico <b>25 kg</b>" })).toBeVisible();
    await expect(page.locator("[data-total='base-iva21:2100']")).toHaveText(money(7_497));
    await expect(page.locator("[data-total='tax-iva21:2100']")).toHaveText(money(1_574));
    await expect(page.locator("[data-total='base-iva10:1000']")).toHaveText(money(2_500));
    await expect(page.locator("[data-total='tax-iva10:1000']")).toHaveText(money(250));
    await expect(page.locator("[data-total='total']")).toHaveText(money(11_821));

    // Issue: the confirmation first, then the number.
    await page.getByRole("button", { name: invEs.issue.action }).click();
    const confirm = page.getByRole("dialog", { name: invEs.issue.title });
    await expect(confirm).toBeVisible();
    await expect(confirm.getByTestId("issue-total")).toHaveText(money(11_821));
    await confirm.getByRole("button", { name: invEs.issue.apply }).click();
    await expect(confirm).toBeHidden();
    await expect.poll(async () => (await invoiceOf(invoiceId))?.status).toBe("issued");
    const number = (await invoiceOf(invoiceId))?.number as string;
    expect(number).toMatch(/^F\d{4}-\d{4,}$/);
    await expect(page.getByRole("heading", { level: 1, name: number })).toBeVisible();

    // Locked: no line changes, no form, no delete; the reason is shown.
    await expect(page.getByText(l.locked)).toBeVisible();
    await expect(page.getByRole("button", { name: l.add })).toHaveCount(0);
    await expect(page.getByRole("button", { name: invEs.issue.action })).toHaveCount(0);
    await tabs(page).getByRole("link", { name: v.record.details }).click();
    await expect(page.getByText(invEs.locks.issued)).toBeVisible();
    await expect(page.getByRole("button", { name: v.form.save })).toHaveCount(0);
    await expect(page.getByTestId("invoice-due")).toBeVisible();
    await noHorizontalScroll(page);

    // The PDF: both parties' tax data, the totals per rate, the markup as text, no compliance claim.
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("link", { name: invEs.pdf.download }).click(),
    ]);
    expect(download.suggestedFilename()).toBe(`${number}.pdf`);
    const text = pdfText(await readFile(await download.path()));
    expect(text).toContain(fill(invEs.pdf.invoice, { number }));
    expect(text).toContain(fill(invEs.pdf.taxId, { taxId }));
    expect(text).toContain("Abono orgánico <b>25 kg</b>");
    expect(text).toContain(money(11_821));
    expect(text).toContain(invEs.pdf.dueDate);
    expect(text).not.toMatch(/verifactu|conforme|homologad|certificad/i);

    // The palette finds it by its number.
    await page.keyboard.press("Control+k");
    await page.getByRole("combobox", { name: es.shell.palette.input }).fill(number);
    await palette(page)
      .getByRole("option", { name: new RegExp(number) })
      .first()
      .click();
    await expect(page.getByRole("heading", { level: 1, name: number })).toBeVisible();

    // The order links to its invoice and can no longer be cancelled.
    await page.goto(`/sales/orders/${orderId}`);
    await expect(page.getByTestId("order-invoice")).toHaveText(
      fill(invEs.fromOrder.viewState, { reference: number, state: invEs.invoice.states.issued }),
    );
    await expect(page.getByRole("button", { name: invEs.fromOrder.create })).toHaveCount(0);
    await page.getByRole("button", { name: salesEs.status.cancel }).click();
    const cancel = page.getByRole("dialog", {
      name: fill(salesEs.status.cancelTitle, { order: orderNumber }),
    });
    await cancel.getByRole("button", { name: salesEs.status.cancelApply }).click();
    await expect(cancel.getByText(invEs.locks.order)).toBeVisible();
    expect((await orderOf(orderId))?.status).toBe("confirmed");

    // Payments (6b): a partial one makes it partly paid (round 1), the second makes it paid.
    await page.goto(`/invoicing/invoices/${invoiceId}`);
    const badge = (state: string) =>
      page.getByRole("article").getByText(state, { exact: true }).first();
    await expect(badge(invEs.invoice.states.issued)).toBeVisible();
    async function registerPayment(amount: string): Promise<void> {
      await page.getByRole("main").getByRole("button", { name: invEs.payments.register }).click();
      const dialog = page.getByRole("dialog", { name: invEs.payments.registerTitle });
      await dialog.getByLabel(invEs.payments.amount).fill(amount);
      await dialog.getByRole("button", { name: invEs.payments.apply }).click();
      await expect(dialog).toBeHidden();
    }
    await registerPayment("50,00");
    await expect.poll(async () => (await stateOf(invoiceId))?.due).toBe(6_821);
    await expect(badge(invEs.invoice.states.partly_paid)).toBeVisible();
    // More than what is due: refused in the dialog.
    await page.getByRole("main").getByRole("button", { name: invEs.payments.register }).click();
    const tooMuch = page.getByRole("dialog", { name: invEs.payments.registerTitle });
    await tooMuch.getByLabel(invEs.payments.amount).fill("100,00");
    await tooMuch.getByRole("button", { name: invEs.payments.apply }).click();
    await expect(tooMuch.getByText(invEs.errors.overDue)).toBeVisible();
    await tooMuch.getByRole("button", { name: invEs.payments.cancel }).click();
    await expect(tooMuch).toBeHidden();
    await registerPayment("68,21");
    await expect.poll(async () => (await stateOf(invoiceId))?.state).toBe("paid");
    await expect(badge(invEs.invoice.states.paid)).toBeVisible();
    await expect(page.getByRole("button", { name: invEs.payments.register })).toHaveCount(0);
    await tabs(page).getByRole("link", { name: invEs.tabs.payments }).click();
    await expect(page.locator("tr[data-payment]")).toHaveCount(2);
    await expect(page.locator("[data-total='due']")).toHaveText(money(0));

    // The dashboard widgets match the database.
    await page.goto("/");
    const figures = await widgetFigures();
    await expect(page.getByTestId("receivables-amount")).toHaveText(money(figures.unpaid));
    await expect(page.getByTestId("revenue-amount")).toHaveText(money(figures.month));

    // A rectifying invoice for the whole of it: a negative draft, issued in series R, and the
    // original then reads as cancelled.
    await page.goto(`/invoicing/invoices/${invoiceId}`);
    await page.getByRole("button", { name: invEs.rectify.action }).click();
    const rectify = page.getByRole("dialog", {
      name: fill(invEs.rectify.title, { invoice: number }),
    });
    await rectify
      .getByLabel(new RegExp(invEs.rectify.reason))
      .fill("Pedido devuelto por el cliente");
    await rectify.getByRole("button", { name: invEs.rectify.apply }).click();
    await expect(page).not.toHaveURL(new RegExp(invoiceId), { timeout: 15_000 });
    await expect(page).toHaveURL(/\/invoicing\/invoices\/[0-9a-f-]{36}/);
    await expect(page.getByTestId("invoice-rectifies")).toHaveText(
      fill(invEs.rectify.rectifies, { invoice: number }),
    );
    await tabs(page).getByRole("link", { name: invEs.tabs.lines }).click();
    await expect(page.locator("[data-total='total']")).toHaveText(money(-11_821));
    await page.getByRole("button", { name: invEs.issue.action }).click();
    await page
      .getByRole("dialog", { name: invEs.issue.title })
      .getByRole("button", { name: invEs.issue.apply })
      .click();
    await expect(page.getByRole("heading", { level: 1, name: /^R\d{4}-\d{4,}$/ })).toBeVisible();
    await page.getByTestId("invoice-rectifies").click();
    await expect(page.getByRole("heading", { level: 1, name: number })).toBeVisible();
    // Cancelled, and as it was paid, its money is to be given back (round 1, J03).
    await expect(badge(invEs.invoice.states.refund_due)).toBeVisible();
    await expect(page.getByTestId("invoice-rectified-by")).toBeVisible();
    expect((await invoiceOf(invoiceId))?.status).toBe("cancelled");
    expect(await stateOf(invoiceId)).toEqual({ state: "refund_due", due: -11_821 });
    await expect(page.getByRole("button", { name: invEs.rectify.action })).toHaveCount(0);
  });
});

test.describe("as the sales person", () => {
  test("sees invoices and edits a draft's lines, but cannot issue", async ({ page }) => {
    test.skip((page.viewportSize()?.width ?? 1280) < 1024, "one screen size is enough here");
    await signIn(page, demoUser("sales"));
    await page.goto(`/invoicing/invoices/${seededInvoices.draft}?tab=lines`);
    await expect(page.getByRole("heading", { level: 2, name: l.title })).toBeVisible();
    await expect(page.getByRole("button", { name: l.add })).toBeVisible();
    await expect(page.getByRole("link", { name: invEs.pdf.download })).toBeVisible();
    await expect(page.getByRole("button", { name: invEs.issue.action })).toHaveCount(0);
    // An issued invoice: read-only for everyone.
    await page.goto(`/invoicing/invoices/${seededInvoices.issued}`);
    await expect(page.getByText(invEs.locks.issued)).toBeVisible();
    await expect(page.getByRole("button", { name: v.form.save })).toHaveCount(0);
  });
});
