// Image uploads with ordinary photos (bug fix 2026-11-30, DIRECTRICES 14.5): a phone-sized photo
// (4000 x 3000, over 5 MB, generated at run time with noise so it does not compress) is larger
// than a Server Action may carry; the browser makes it smaller first, so it is saved and shown on
// the product and as the company logo, and the stored object stays within the limit. A text file
// renamed .jpg and an SVG are refused with the card's message, never the error page; a large
// non-image is refused in the browser without being sent. Against the production build (the
// `prod` project), where the error page was seen. Desktop only.
import { expect, test, type Page } from "@playwright/test";

import es from "../messages/es.json";
import { svgBytes } from "../tests/fixtures/images";

import { closeHelpers, demoUser, signIn } from "./helpers/auth";
import { closeInventoryDb, imageOf, removeInventoryRows, seedProduct } from "./helpers/inventory";
import {
  lockSettings,
  readSettingsRow,
  removeLogosSince,
  restoreSettings,
  unlockSettings,
  type SettingsRow,
} from "./helpers/settings";
import { runTag } from "./helpers/users";

const MB = 1024 * 1024;
// The stored limits (modules/inventory/models/product.ts PRODUCT_IMAGE_MAX_BYTES,
// core/settings/logo.ts LOGO_MAX_BYTES; server code, not imported here).
const PRODUCT_IMAGE_MAX_BYTES = 3 * MB;
const LOGO_MAX_BYTES = 512 * 1024;

const v = es.views;
const logo = es.settings.company.logo;
const tag = runTag();
const startedAt = new Date();
let original: SettingsRow | undefined;

const notAnImage = Buffer.from("Esto no es una foto, es un texto con extensión .jpg\n", "utf8");

/** A 4000 x 3000 JPEG of random noise, made by the browser: about 8–10 MB. */
async function phonePhoto(page: Page): Promise<Buffer> {
  const base64 = await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 4000;
    canvas.height = 3000;
    const context = canvas.getContext("2d") as CanvasRenderingContext2D;
    const pixels = context.createImageData(canvas.width, canvas.height);
    const data = pixels.data;
    for (let index = 0; index < data.length; index += 4) {
      data[index] = Math.random() * 256;
      data[index + 1] = Math.random() * 256;
      data[index + 2] = Math.random() * 256;
      data[index + 3] = 255;
    }
    context.putImageData(pixels, 0, 0);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.85),
    );
    const url = await new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.readAsDataURL(blob as Blob);
    });
    return url.slice(url.indexOf(",") + 1);
  });
  return Buffer.from(base64, "base64");
}

async function choose(page: Page, inputId: string, name: string, type: string, bytes: Buffer) {
  await page.locator(`#${inputId}`).setInputFiles({ name, mimeType: type, buffer: bytes });
  await expect(page.getByText(name)).toBeVisible();
}

/** Clicks the upload button and waits for the server's answer (the Server Action's POST). */
async function upload(page: Page, button: string): Promise<void> {
  const answered = page.waitForResponse((response) => response.request().method() === "POST");
  await page.getByRole("button", { name: button }).click();
  await answered;
}

const toast = (page: Page, text: string) => page.getByRole("dialog").filter({ hasText: text });
const alert = (page: Page, text: string) =>
  page.getByTestId("form-alert").filter({ hasText: text });

/** The page is still the app's own, not the error page. */
async function noErrorPage(page: Page): Promise<void> {
  await expect(page.getByText(es.common.errorPage.title)).toHaveCount(0);
}

test.describe.configure({ mode: "serial", timeout: 180_000 });

test.beforeAll(async () => {
  test.setTimeout(600_000);
  // The settings row is shared with the settings specs: take turns, put it back afterwards.
  await lockSettings();
  original = await readSettingsRow();
});

test.afterAll(async () => {
  try {
    if (original) {
      await restoreSettings(original);
      await removeLogosSince(startedAt, original.logo_path);
    }
    await removeInventoryRows(tag);
  } finally {
    await unlockSettings();
    await closeInventoryDb();
    await closeHelpers();
  }
});

test.beforeEach(async ({ page }) => {
  await signIn(page, demoUser("admin"));
});

test("a phone photo is made smaller and saved as the product image; other files are refused", async ({
  page,
}) => {
  const id = await seedProduct(`Producto con foto ${tag}`);
  await page.goto(`/inventory/products/${id}`);
  const photo = await phonePhoto(page);
  expect(photo.length).toBeGreaterThan(5 * MB);

  // A text file named .jpg: the server refuses it by its content.
  await choose(page, "image-image_path", "foto.jpg", "image/jpeg", notAnImage);
  await upload(page, v.images.upload);
  await expect(alert(page, v.images.refused.not_an_image)).toBeVisible();
  // An SVG: refused the same way.
  await choose(page, "image-image_path", "dibujo.svg", "image/svg+xml", svgBytes);
  await upload(page, v.images.upload);
  await expect(alert(page, v.images.refused.not_an_image)).toBeVisible();
  // A large file that is no picture: refused in the browser, nothing is sent (a fresh page, so
  // the alert can only come from the browser's own check).
  await page.reload();
  await expect(alert(page, v.images.refused.not_an_image)).toHaveCount(0);
  const sent: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST") sent.push(request.url());
  });
  await choose(page, "image-image_path", "grande.jpg", "image/jpeg", Buffer.alloc(5 * MB, 65));
  await page.getByRole("button", { name: v.images.upload }).click();
  await expect(alert(page, v.images.refused.not_an_image)).toBeVisible();
  expect(sent).toEqual([]);
  await noErrorPage(page);
  expect(await imageOf(id)).toBeNull();

  // The phone photo: made smaller in the browser, saved and shown.
  await choose(page, "image-image_path", "IMG_0001.jpg", "image/jpeg", photo);
  await upload(page, v.images.upload);
  await expect(toast(page, v.images.saved)).toBeVisible();
  await noErrorPage(page);
  const image = page.getByTestId("record-image");
  await expect(image).toBeVisible();
  await expect.poll(() => imageOf(id)).toMatch(/^products\/[0-9a-f-]{36}\.(webp|jpg|png)$/);
  const served = await page.request.get((await image.getAttribute("src")) as string);
  expect(served.status()).toBe(200);
  const stored = (await served.body()).length;
  expect(stored).toBeGreaterThan(0);
  expect(stored).toBeLessThanOrEqual(PRODUCT_IMAGE_MAX_BYTES);
});

test("a phone photo is made smaller and saved as the company logo; other files are refused", async ({
  page,
}) => {
  await page.goto("/settings/company");
  const photo = await phonePhoto(page);

  await choose(page, "company-logo", "logo.jpg", "image/jpeg", notAnImage);
  await upload(page, logo.upload);
  await expect(alert(page, logo.refused.not_an_image)).toBeVisible();
  await choose(page, "company-logo", "logo.svg", "image/svg+xml", svgBytes);
  await upload(page, logo.upload);
  await expect(alert(page, logo.refused.not_an_image)).toBeVisible();
  await noErrorPage(page);

  await choose(page, "company-logo", "IMG_0002.jpg", "image/jpeg", photo);
  await upload(page, logo.upload);
  await expect(toast(page, logo.saved)).toBeVisible();
  await noErrorPage(page);
  const image = page.getByRole("img", { name: logo.alt });
  await expect(image).toBeVisible();
  await expect
    .poll(async () => (await readSettingsRow()).logo_path)
    .toMatch(/^logos\/[0-9a-f-]{36}\.(webp|jpg|png)$/);
  const served = await page.request.get((await image.getAttribute("src")) as string);
  expect(served.status()).toBe(200);
  expect((await served.body()).length).toBeLessThanOrEqual(LOGO_MAX_BYTES);
});
