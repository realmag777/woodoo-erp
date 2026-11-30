// Finding things and understanding history (user testing round 1, task B), as the salesperson of
// the demo company, on the desktop: names typed without accents and phone numbers are found in
// the list and the command palette (C01); an order's history names its customers and lists the
// changes of its lines (C03, C04); a stock move names its order and links to it (C09); the
// language menu names "Español" with a capital (R01); a Spanish CSV is separated by ";" (J05).
import { readFile } from "node:fs/promises";

import { expect, test, type Page } from "@playwright/test";

import es from "../messages/es.json";
import invEs from "../modules/inventory/i18n/es.json";
import salesEs from "../modules/sales/i18n/es.json";

import { closeHelpers, demoUser, signIn } from "./helpers/auth";
import { csvSeparator } from "./helpers/csv";
import {
  changeDraftOrder,
  closeSalesDb,
  orderOf,
  removeSalesRows,
  seedCustomer,
  seedDraftOrder,
  seedSaleProduct,
} from "./helpers/sales";
import { runTag } from "./helpers/users";

const tag = runTag();
const st = salesEs.status;
const palette = (page: Page) => page.getByRole("dialog", { name: es.shell.palette.title });
const history = (page: Page) => page.getByRole("complementary", { name: es.timeline.region });
const fill = (text: string, values: Record<string, string>) =>
  Object.entries(values).reduce((out, [name, value]) => out.replace(`{${name}}`, value), text);

test.afterAll(async () => {
  await removeSalesRows(tag);
  await closeSalesDb();
  await closeHelpers();
});

test.describe("as the salesperson", () => {
  test.describe.configure({ timeout: 120_000 });

  test("finds names typed without accents, and contacts by their phone digits", async ({
    page,
  }) => {
    await signIn(page, demoUser("sales"));
    for (const [q, name] of [
      ["Martinez", "Ana Martínez"],
      ["raco", "Bar Restaurante El Racó S.L."],
      ["600 000 101", "Construcciones Levante S.L."],
      ["+34600000101", "Construcciones Levante S.L."],
    ] as const) {
      await page.goto(`/crm/contacts?q=${encodeURIComponent(q)}`);
      await expect(
        page.getByRole("link", { name }).filter({ visible: true }).first(),
      ).toBeVisible();
    }
    // The command palette too, and "no results" said once.
    await page.keyboard.press("Control+k");
    const input = page.getByRole("combobox", { name: es.shell.palette.input });
    await input.fill("xativa");
    await expect(
      palette(page)
        .getByRole("option", { name: /El Racó/ })
        .first(),
    ).toBeVisible();
    await input.fill(`${tag}zzz`);
    await expect(palette(page).getByText("Ningún resultado")).toBeVisible();
    await expect(palette(page).getByText(es.shell.palette.empty)).toHaveCount(0);
  });

  test("reads an order's history by names, its lines' changes, and its stock moves' link", async ({
    page,
  }) => {
    const first = await seedCustomer(`${tag} Talleres Ruiz S.L.`, "B46765432");
    const second = await seedCustomer(`${tag} Hotel Mar Azul S.L.`, "B46765432");
    const product = `${tag} Atornillador inalámbrico 12 V`;
    const productId = await seedSaleProduct(product, { price: 6490, tax: "iva21", stock: 10 });
    const ids = await seedDraftOrder(first, {
      productId,
      description: product,
      quantity: "2",
      price: 6490,
    });
    await changeDraftOrder(ids, { customerId: second, quantity: "4" });
    const number = (await orderOf(ids.orderId))?.number as string;

    await signIn(page, demoUser("sales"));
    await page.goto(`/sales/orders/${ids.orderId}`);
    const panel = history(page);
    await expect(panel.getByRole("heading", { name: es.timeline.title })).toBeVisible();
    // The customer by name, never its id; the line's change with its quantity.
    await expect(panel.getByText(`${tag} Talleres Ruiz S.L.`).first()).toBeVisible();
    await expect(panel.getByText(`${tag} Hotel Mar Azul S.L.`).first()).toBeVisible();
    await expect(
      panel.getByText(
        fill(es.timeline.summary.childChanged, { model: "línea de pedido", title: product }),
      ),
    ).toBeVisible();
    await expect(panel).not.toContainText(/[0-9a-f]{8}-[0-9a-f]{4}-/);

    // Confirm it: the reservation's stock move names the order and opens it.
    await page.getByRole("button", { name: st.confirm, exact: true }).click();
    const confirm = page.getByRole("dialog", { name: fill(st.confirmTitle, { order: number }) });
    await confirm.getByRole("button", { name: st.confirmApply }).click();
    await expect(confirm).toBeHidden();
    await page.goto(`/inventory/products/${productId}?tab=stock`);
    const moves = page
      .getByRole("region", { name: invEs.tabs.moves })
      .or(page.locator("section", { has: page.getByRole("heading", { name: invEs.tabs.moves }) }));
    const source = moves.getByRole("link", { name: `${salesEs.order.singular} ${number}` });
    await expect(source.first()).toBeVisible();
    await expect(moves).not.toContainText("sales.order");
    await source.first().click();
    await expect(page.getByRole("heading", { level: 1, name: number })).toBeVisible();
  });

  test("names languages with a capital and exports CSV the Spanish way", async ({ page }) => {
    await signIn(page, demoUser("sales"));
    await page.goto("/crm/contacts?q=Martinez");
    const download = page.waitForEvent("download");
    await page.getByRole("link", { name: es.views.list.export }).filter({ visible: true }).click();
    const csv = await readFile(await (await download).path(), "utf8");
    expect(csvSeparator(csv)).toBe(";");
    expect(csv.split("\r\n").filter((line) => line.includes("Ana Martínez"))).toHaveLength(1);

    await page.getByRole("button", { name: es.common.language }).click();
    await expect(page.getByRole("menuitemradio", { name: "Español" })).toBeVisible();
  });
});
