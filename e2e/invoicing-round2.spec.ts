// User-testing round 2, task D1 (docs/qa/round-2/triage.md), desktop flows: "Crear factura" on an
// order with nothing delivered first says so, with what it bills and the total (C02); the
// salesperson deletes the draft she made with "Eliminar borrador", and the order is left to
// invoice again (L01, C02); the undo of an invoice made from an order names what goes away and
// works (L01, L02). Every record carries this run's tag and is removed afterwards.
import { expect, test, type Page } from "@playwright/test";

import es from "../messages/es.json";
import invEs from "../modules/invoicing/i18n/es.json";

import { closeHelpers, demoUser, signIn } from "./helpers/auth";
import {
  closeInvoicingDb,
  invoiceOf,
  removeInvoicingRows,
  seedConfirmedOrder,
} from "./helpers/invoicing";
import { closeSalesDb, removeSalesRows, seedCustomer } from "./helpers/sales";
import { runTag } from "./helpers/users";

const v = es.views;
const tl = es.timeline;
const tag = runTag();

const money = (cents: number) =>
  new Intl.NumberFormat("es-ES", {
    style: "currency",
    currency: "EUR",
    useGrouping: "always",
  }).format(cents / 100);
/** The ICU plural's "other" branch with its number: "Deshacer en 3 registros". */
const other = (text: string, count: number) =>
  (/other \{([^}]*)\}/.exec(text)?.[1] ?? "").replace("#", String(count));

// Two lines at 21 %: 6 × 18,90 € and 3,25 × 5,60 € = 113,40 + 18,20 = 131,60 €; VAT 27,64 €.
const lines = [
  {
    description: "Camiseta de trabajo reflectante",
    quantity: "6",
    price: 1_890,
    rate: "iva21" as const,
    rateBp: 2100,
    net: 11_340,
    tax: 2_381,
  },
  {
    description: "Clavos de acero 50 mm",
    quantity: "3.25",
    price: 560,
    rate: "iva21" as const,
    rateBp: 2100,
    net: 1_820,
    tax: 382,
  },
];
const total = 13_160 + 2_764;

test.afterAll(async () => {
  await removeInvoicingRows(tag);
  await removeSalesRows(tag);
  await closeInvoicingDb();
  await closeSalesDb();
  await closeHelpers();
});

/** "Crear factura" on the order, through its confirmation; answers the new draft's id. */
async function createInvoice(page: Page, orderId: string): Promise<string> {
  await page.goto(`/sales/orders/${orderId}?tab=lines`);
  await page.getByRole("button", { name: invEs.fromOrder.create }).click();
  const create = page.getByRole("dialog", { name: invEs.fromOrder.confirmTitle });
  await expect(create.getByText(invEs.fromOrder.confirmOrdered)).toBeVisible();
  await expect(create.getByTestId("invoice-nothing-delivered")).toHaveText(
    invEs.fromOrder.nothingDelivered,
  );
  await expect(create.getByTestId("invoice-confirm-lines").getByRole("listitem")).toHaveText([
    /Camiseta de trabajo reflectante\s*× 6/,
    /Clavos de acero 50 mm\s*× 3,25/,
  ]);
  await expect(create.getByTestId("invoice-confirm-total")).toHaveText(money(total));
  await create.getByRole("button", { name: invEs.fromOrder.apply }).click();
  await expect(page).toHaveURL(/\/invoicing\/invoices\/[0-9a-f-]{36}/, { timeout: 15_000 });
  return new URL(page.url()).pathname.split("/").pop() as string;
}

test.describe("round 2, invoicing", () => {
  test.describe.configure({ timeout: 180_000 });

  test.beforeEach(({ page }) => {
    test.skip((page.viewportSize()?.width ?? 1280) < 1024, "the full flows run on the desktop");
  });

  test("the salesperson confirms, then deletes her draft; the order is free again", async ({
    page,
  }) => {
    const customerId = await seedCustomer(`${tag} Bar Restaurante El Racó S.L.`, "B46123456");
    const orderId = await seedConfirmedOrder(customerId, lines);
    await signIn(page, demoUser("sales"));

    // Cancel first: nothing is made.
    await page.goto(`/sales/orders/${orderId}?tab=lines`);
    await page.getByRole("button", { name: invEs.fromOrder.create }).click();
    const create = page.getByRole("dialog", { name: invEs.fromOrder.confirmTitle });
    await create.getByRole("button", { name: invEs.fromOrder.back }).click();
    await expect(create).toBeHidden();
    await expect(page.getByTestId("order-invoice")).toHaveCount(0);

    const invoiceId = await createInvoice(page, orderId);
    expect((await invoiceOf(invoiceId))?.status).toBe("draft");

    const reference = (await page.getByRole("heading", { level: 1 }).textContent()) ?? "";
    await page.getByRole("main").getByRole("button", { name: invEs.deleteDraft.action }).click();
    const confirm = page.getByRole("dialog", {
      name: invEs.deleteDraft.title.replace("{reference}", reference),
    });
    await expect(confirm.getByText(invEs.deleteDraft.textOrder, { exact: false })).toBeVisible();
    await confirm.getByRole("button", { name: invEs.deleteDraft.apply }).click();
    await expect(page).toHaveURL(/\/invoicing\/invoices\?deleted=[0-9a-f-]{36}/);

    // The order: no invoice, nothing invoiced, "Crear factura" offered again.
    await page.goto(`/sales/orders/${orderId}?tab=lines`);
    await expect(page.getByTestId("order-invoice")).toHaveCount(0);
    await expect(page.locator("td[data-cell='invoiced']")).toHaveText(["0", "0"]);
    await expect(page.getByRole("button", { name: invEs.fromOrder.create })).toBeVisible();
  });

  test("the undo of an invoice made from an order names what it deletes, and works", async ({
    page,
  }) => {
    const customerId = await seedCustomer(`${tag} Reformas Turia S.L.`, "B46654321");
    const orderId = await seedConfirmedOrder(customerId, lines);
    await signIn(page, demoUser("manager"));
    await createInvoice(page, orderId);
    const reference = (await page.getByRole("heading", { level: 1 }).textContent()) ?? "";

    const entry = page
      .getByRole("complementary", { name: tl.region })
      .locator("li[data-entry=change]")
      .filter({ hasText: tl.summary.created })
      .first();
    await entry.getByRole("button", { name: tl.entry.menu }).click();
    await page.getByRole("menuitem", { name: tl.entry.undo }).click();
    const undo = page.getByRole("dialog", { name: v.undo.title });
    // Three records the operation created: the draft and its two lines, by name, no empty tables.
    await expect(undo.getByText(other(v.undo.descriptionRemoved, 3))).toBeVisible();
    await expect(
      undo.getByRole("heading", {
        name: v.undo.removed.replace("{title}", `Factura ${reference}`),
      }),
    ).toBeVisible();
    await expect(
      undo.getByRole("heading", {
        name: v.undo.removed.replace("{title}", "Línea de factura Clavos de acero 50 mm"),
      }),
    ).toBeVisible();
    await expect(undo.locator("table")).toHaveCount(0);
    await undo.getByRole("button", { name: other(v.undo.apply, 3) }).click();
    await expect(page.getByRole("dialog").filter({ hasText: other(v.undo.done, 3) })).toBeVisible();
    // Soft-deleted: gone from the order, which may be invoiced again.
    await page.goto(`/sales/orders/${orderId}?tab=lines`);
    await expect(page.getByTestId("order-invoice")).toHaveCount(0);
    await expect(page.getByRole("button", { name: invEs.fromOrder.create })).toBeVisible();
  });
});
