// No CSP violation, console error or failed request on the inventory pages (DIRECTRICES 14.7,
// docs/design.md 4.2): the `prod` project runs this against a production build, where styles need
// the nonce. As the warehouse person: the products list with its thumbnails, a product's page with
// its image card (a PNG uploaded and served by /api/images), the "Adjust stock" dialog and its
// toast's Undo preview, the Stock tab with the moves, the moves list, the low-stock page and the
// dashboard widget. The product carries this run's tag and is removed afterwards.
import { expect, test, type Page } from "@playwright/test";

import es from "../messages/es.json";
import invEs from "../modules/inventory/i18n/es.json";

import { closeHelpers, demoUser, signIn } from "./helpers/auth";
import { closeInventoryDb, removeInventoryRows, seedProduct } from "./helpers/inventory";
import { runTag } from "./helpers/users";

const v = es.views;
const a = invEs.adjust;
const tag = runTag();

const pngBytes = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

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
  await removeInventoryRows(tag);
  await closeInventoryDb();
  await closeHelpers();
});

test("the inventory pages raise no CSP violation and no console error", async ({ page }) => {
  test.setTimeout(180_000);
  const name = `${tag} Sierra de costilla`;
  const id = await seedProduct(name, { stock: 4, minimum: 2 });
  const problems = await watch(page);
  await signIn(page, demoUser("warehouse"));

  // The product page: its image card, a PNG uploaded and shown.
  await page.goto(`/inventory/products/${id}`);
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  await page
    .locator("#image-image_path")
    .setInputFiles({ name: "sierra.png", mimeType: "image/png", buffer: pngBytes });
  await page.getByRole("button", { name: v.images.upload }).click();
  await expect(page.getByTestId("record-image")).toBeVisible();
  await expect
    .poll(() =>
      page
        .getByTestId("record-image")
        .evaluate((image) => (image as HTMLImageElement).naturalWidth),
    )
    .toBe(1);
  // The image's own answer: the sniffed type, sandboxed, not the page policy.
  const src = (await page.getByTestId("record-image").getAttribute("src")) as string;
  const served = await page.request.get(src);
  expect(served.headers()["content-type"]).toBe("image/png");
  expect(served.headers()["content-security-policy"]).toBe("default-src 'none'; sandbox");

  // The adjustment dialog, its toast and the Undo preview (cancelled).
  await page.goto(`/inventory/products/${id}?tab=stock`);
  await page.getByRole("button", { name: a.open }).click();
  const dialog = page.getByRole("dialog", { name: a.title });
  await dialog.getByRole("radio", { name: a.modes.delta }).check();
  await dialog.getByLabel(a.quantityDelta).fill("2");
  await dialog.getByLabel(a.reason).fill("Entrada de proveedor");
  await dialog.getByRole("button", { name: a.confirm }).click();
  const toast = page.getByRole("dialog").filter({ hasText: a.done.split(":")[0] as string });
  await expect(toast).toBeVisible();
  await toast.getByRole("button", { name: v.form.undo }).click();
  const undo = page.getByRole("dialog", { name: v.undo.title });
  await expect(undo).toBeVisible();
  await undo.getByRole("button", { name: v.undo.cancel }).click();
  await expect(page.getByRole("link", { name: "Entrada de proveedor" })).toBeVisible();

  // The list with the thumbnail, the moves, low stock, the dashboard widget.
  await page.goto(`/inventory/products?q=${encodeURIComponent(tag)}`);
  await expect(page.getByTestId("list-thumbnail").filter({ visible: true })).toHaveCount(1);
  await page.goto("/inventory/moves");
  await expect(page.getByRole("heading", { level: 1, name: invEs.move.plural })).toBeVisible();
  await page.goto("/inventory/low-stock");
  await expect(page.getByRole("heading", { level: 1, name: invEs.lowStock.title })).toBeVisible();
  await page.goto("/");
  await expect(page.getByTestId("widget-low-stock")).toBeVisible();

  expect(problems).toEqual([]);
});
