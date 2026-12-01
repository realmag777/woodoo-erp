// Module inventory, stage 4a (docs/briefs/04-module-inventory.md, the 4a criteria; DIRECTRICES 3.5,
// 3.6, 5.2, 8.2, 14.1, 14.5): as the warehouse person, create a product (the list's "New"), give it
// an image (an SVG named .png is refused, a PNG is saved and shown, also as the list's thumbnail),
// adjust its stock in the dialog (empty quantity and reason refused first) — the move shows in the
// product's history — and take the adjustment back with the toast's Undo: the undo writes the
// opposite move. The sales person sees the product and its stock but no "Adjust stock" and a
// read-only form; the low-stock list and the dashboard widget show the seeded products below their
// minimum. Desktop and 360 px. Products carry this run's tag and are removed afterwards.
import { expect, test, type Page } from "@playwright/test";

import es from "../messages/es.json";
import invEs from "../modules/inventory/i18n/es.json";

import { closeHelpers, demoUser, field, signIn } from "./helpers/auth";
import {
  closeInventoryDb,
  imageOf,
  movesOf,
  onHand,
  removeInventoryRows,
  seededProducts,
} from "./helpers/inventory";
import { runTag } from "./helpers/users";

const v = es.views;
const p = invEs.product;
const a = invEs.adjust;
const tag = runTag();

const isMobile = (page: Page) => (page.viewportSize()?.width ?? 1280) < 768;
const fill = (text: string, values: Record<string, string>) =>
  Object.entries(values).reduce((out, [name, value]) => out.replace(`{${name}}`, value), text);
/** The "one" branch of an ICU plural, with the count. */
const one = (icu: string) => (/one \{([^}]*)\}/.exec(icu)?.[1] ?? "").replace("#", "1");

const pngBytes = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);
const svgBytes = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
  "utf8",
);

async function noHorizontalScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

/** Picks an option of a select by its field label. */
async function choose(page: Page, label: string, option: string): Promise<void> {
  await page
    .getByRole("combobox", { name: new RegExp(`^${label}\\s*\\*?$`) })
    .filter({ visible: true })
    .click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

async function uploadImage(page: Page, name: string, bytes: Buffer, type: string) {
  await page.locator("#image-image_path").setInputFiles({ name, mimeType: type, buffer: bytes });
  await expect(page.getByText(name)).toBeVisible();
}

test.afterAll(async () => {
  await removeInventoryRows(tag);
  await closeInventoryDb();
  await closeHelpers();
});

test.describe("as the warehouse person", () => {
  test.describe.configure({ timeout: 180_000 });

  test("create a product with an image, adjust its stock, undo the adjustment", async ({
    page,
  }) => {
    const name = `${tag} Llave inglesa 250 mm`;
    await signIn(page, demoUser("warehouse"));

    // New product from the list.
    await page.goto("/inventory/products");
    await expect(page.getByRole("heading", { level: 1, name: p.plural })).toBeVisible();
    await page.getByRole("link", { name: v.list.new }).first().click();
    await expect(
      page.getByRole("heading", { level: 1, name: fill(v.create.title, { model: p.singular }) }),
    ).toBeVisible();
    await field(page, p.fields.sku).fill(`${tag}-LL250`);
    await field(page, p.fields.name).fill(name);
    await choose(page, p.fields.kind, p.kinds.product);
    await choose(page, p.fields.unit, "ud");
    await field(page, p.fields.sale_price).fill("12,50");
    await choose(page, p.fields.tax_rate, "IVA general");
    await field(page, p.fields.min_stock).fill("3");
    await page.getByRole("button", { name: v.form.save }).filter({ visible: true }).click();
    await expect(page).toHaveURL(/\/inventory\/products\/[0-9a-f-]{36}/, { timeout: 15_000 });
    const id = new URL(page.url()).pathname.split("/").pop() as string;
    await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();

    // The image: an SVG renamed to .png is refused by its content; a PNG is saved and shown.
    await uploadImage(page, "foto.png", svgBytes, "image/png");
    await expect(
      page.getByRole("alert").filter({ hasText: v.images.refused.not_an_image }),
    ).toBeVisible();
    expect(await imageOf(id)).toBeNull();
    await uploadImage(page, "llave.png", pngBytes, "image/png");
    await expect(page.getByRole("dialog").filter({ hasText: v.images.saved })).toBeVisible();
    await expect(page.getByTestId("record-image")).toBeVisible();
    expect(await imageOf(id)).toMatch(/^products\/[0-9a-f-]{36}\.png$/);

    // Adjust the stock from the Stock tab: empty input refused, then a count with its reason.
    await page.goto(`/inventory/products/${id}?tab=stock`);
    await expect(page.getByRole("heading", { level: 2, name: invEs.stock.levels })).toBeVisible();
    await page.getByRole("button", { name: a.open }).click();
    const dialog = page.getByRole("dialog", { name: a.title });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: a.confirm }).click();
    await expect(dialog.getByText(a.errors.quantity)).toBeVisible();
    await expect(dialog.getByText(a.errors.reason)).toBeVisible();
    // A count: the dialog starts on "goods in / out".
    await dialog.getByRole("radio", { name: a.modes.set }).check();
    await dialog.getByLabel(a.quantitySet).fill("10");
    await dialog.getByLabel(a.reason).fill("Recuento de apertura");
    await dialog.getByRole("button", { name: a.confirm }).click();
    await expect(dialog).toBeHidden();
    const toast = page
      .getByRole("dialog")
      .filter({ hasText: fill(a.done, { from: "0", to: "10", unit: "ud" }) });
    await expect(toast).toBeVisible();
    await expect.poll(() => onHand(id)).toBe("10.000");
    // The history shows the move.
    await expect(page.getByRole("link", { name: "Recuento de apertura" })).toBeVisible();
    await expect(page.getByTestId("stock-onHand")).toContainText("10");

    // Undo from the toast: the preview, then the opposite move (stock is never restored as a value).
    await toast.getByRole("button", { name: v.form.undo }).focus();
    await page.keyboard.press("Enter");
    const undo = page.getByRole("dialog", { name: v.undo.title });
    await expect(undo).toBeVisible();
    // The stock effect in words, and the opposite move as an added record, not a "restore".
    await expect(undo.getByText(`Stock de ${name}: 10 → 0 ud`)).toBeVisible();
    await expect(undo.getByText(one(v.undo.descriptionAdded))).toBeVisible();
    await expect(undo.getByText(one(v.undo.description))).toHaveCount(0);
    await undo.getByRole("button", { name: one(v.undo.apply) }).click();
    await expect.poll(() => onHand(id)).toBe("0.000");
    await expect
      .poll(() => movesOf(id))
      .toEqual([
        { kind: "adjustment", quantity: "10.000", reason: "Recuento de apertura", reverses: false },
        { kind: "adjustment", quantity: "-10.000", reason: "Recuento de apertura", reverses: true },
      ]);
    await expect(page.getByRole("link", { name: "Recuento de apertura" })).toHaveCount(2);

    // The list shows the product with its thumbnail (desktop table, mobile cards).
    await page.goto(`/inventory/products?q=${encodeURIComponent(tag)}`);
    await expect(page.getByRole("link", { name }).filter({ visible: true })).toBeVisible();
    await expect(page.getByTestId("list-thumbnail").filter({ visible: true })).toHaveCount(1);
    await noHorizontalScroll(page);
  });
});

test.describe("as the sales person", () => {
  test("sees a product and its stock, but cannot adjust or edit it", async ({ page }) => {
    await signIn(page, demoUser("sales"));
    await page.goto(`/inventory/products/${seededProducts.hammer.id}?tab=stock`);
    await expect(
      page.getByRole("heading", { level: 1, name: seededProducts.hammer.name }),
    ).toBeVisible();
    await expect(page.getByRole("heading", { level: 2, name: invEs.stock.levels })).toBeVisible();
    await expect(page.getByRole("button", { name: a.open })).toHaveCount(0);
    await page.goto(`/inventory/products/${seededProducts.hammer.id}`);
    await expect(page.getByRole("button", { name: v.form.save })).toHaveCount(0);
    // The cost is shown only to people who may write products.
    await expect(page.getByText(p.fields.cost, { exact: true })).toHaveCount(0);
    // No "New" either: sales read products.
    await page.goto("/inventory/products");
    await expect(page.getByRole("link", { name: v.list.new })).toHaveCount(0);
    await noHorizontalScroll(page);
  });
});

test.describe("low stock", () => {
  test("the list and the dashboard widget show the products below their minimum", async ({
    page,
  }) => {
    await signIn(page, demoUser("readonly"));
    // The widget on the dashboard (the sign-in lands there).
    const widget = page.getByTestId("widget-low-stock");
    await expect(widget).toBeVisible();
    await expect(widget.getByRole("link", { name: seededProducts.plugs.name })).toBeVisible();
    await expect(widget.getByRole("link", { name: seededProducts.screwdriver.name })).toBeVisible();
    await widget.getByRole("link", { name: invEs.widgets.viewAll }).click();
    await expect(page.getByRole("heading", { level: 1, name: invEs.lowStock.title })).toBeVisible();
    const link = page
      .getByRole("link", { name: seededProducts.screwdriver.name })
      .filter({ visible: true });
    await expect(link).toBeVisible();
    await expect(
      page.getByRole("link", { name: seededProducts.hammer.name }).filter({ visible: true }),
    ).toHaveCount(0);
    await link.click();
    await expect(page.getByText(invEs.stock.belowMinimum)).toBeVisible();
    if (!isMobile(page)) await noHorizontalScroll(page);
  });
});
