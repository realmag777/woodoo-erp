// No CSP violation, console error or failed request in the bulk editor (DIRECTRICES 14.7,
// docs/design.md 4.2): the `prod` project runs this against a production build, where styles need
// the nonce — TanStack Table and Virtual only set style attributes. As the warehouse person: the
// grid scrolled (virtual rows), a cell edited (pending), the pending bar, a bulk operation's dialog,
// the preview (virtual list) cancelled, the history page. The products carry this run's tag and are
// removed afterwards; nothing is applied.
import { expect, test, type Page } from "@playwright/test";

import es from "../messages/es.json";
import invEs from "../modules/inventory/i18n/es.json";

import { closeHelpers, demoUser, signIn } from "./helpers/auth";
import { closeInventoryDb, removeInventoryRows, seedCategoryProducts } from "./helpers/inventory";
import { runTag } from "./helpers/users";

const b = es.views.bulk;
const tag = runTag();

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

test("the bulk editor raises no CSP violation and no console error", async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 1280) < 768, "the grid is the desktop's");
  test.setTimeout(180_000);
  const { categoryId } = await seedCategoryProducts(`Polos ${tag}`, 260, 900);
  const problems = await watch(page);
  await signIn(page, demoUser("warehouse"));
  await page.goto(`/inventory/bulk-editor?f[category][in]=${categoryId}`);
  await expect(page.getByRole("heading", { level: 1, name: invEs.bulk.title })).toBeVisible();
  const grid = page.getByRole("grid");
  await expect(grid).toHaveAttribute("aria-rowcount", "261");

  // Virtual rows: the end of the grid loads the second page of rows.
  await page.locator("#grid-cell-0-1").focus();
  await page.keyboard.press("Control+End");
  await expect(page.locator('[role="row"][data-row$="talla 260"]')).toBeVisible();
  await page.keyboard.press("Control+Home");

  // A cell edited: pending, the bar; discarded.
  await page.locator("#grid-cell-0-3").focus();
  await page.keyboard.type("8");
  await page.keyboard.press("Enter");
  await expect(page.locator("[data-pending]")).toHaveCount(1);
  await page.getByRole("button", { name: b.pending.discard }).click();
  await page.getByRole("button", { name: b.pending.discardConfirm }).click();
  await expect(page.locator("[data-pending]")).toHaveCount(0);

  // A bulk operation and its preview, cancelled.
  await page.getByRole("button", { name: b.toolbar.selectAll.replace("{total}", "260") }).click();
  await page.getByRole("button", { name: b.toolbar.action }).click();
  await page.getByRole("menuitem", { name: b.ops.amount }).click();
  const dialog = page.getByRole("dialog", { name: b.ops.amount });
  await dialog.getByLabel(b.dialog.amount).fill("1");
  await dialog.getByRole("button", { name: b.dialog.preview }).click();
  const preview = page.getByRole("dialog", { name: b.preview.title });
  await expect(preview.getByTestId("preview-counts")).toBeVisible();
  await preview.getByRole("button", { name: b.preview.cancel }).click();
  await expect(preview).toBeHidden();

  await page.getByRole("link", { name: b.toolbar.history }).click();
  await expect(page.getByRole("heading", { level: 1, name: b.history.title })).toBeVisible();

  expect(problems).toEqual([]);
});
