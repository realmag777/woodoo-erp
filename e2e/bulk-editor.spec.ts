// The products' bulk editor, stage 4b (docs/briefs/04-module-inventory.md 4b; DIRECTRICES 13;
// docs/design.md 3, 11.7): as the warehouse person, select every product of a category by the
// filter (55, its own fixture), increase the price 10 %, preview (before → after, typed count
// > 50), apply; round to .99 the same way; then undo the rounding from the history — the prices
// come back. Keyboard only: edit three cells (Enter, typing, Tab), see them pending, an invalid
// value blocks the review until Ctrl+Z reverts it, Ctrl+Enter opens the preview, apply. Pending
// edits lock the page: Back asks, the app's navigation and the address-changing controls are
// disabled until Discard or Apply, which leave no extra history entry.
// A price changed after the preview: the apply is refused, a new preview applies. At 360 px the
// grid is a list with the same toolbar: select two products and set a value. A person without the
// bulk right gets the refused state. The products carry this run's tag and are removed afterwards.
import { expect, test, type Page } from "@playwright/test";

import es from "../messages/es.json";
import invEs from "../modules/inventory/i18n/es.json";

import { closeHelpers, demoUser, signIn } from "./helpers/auth";
import {
  closeInventoryDb,
  lastOperationOf,
  productValues,
  removeInventoryRows,
  salePrices,
  seedCategoryProducts,
  setSalePrice,
} from "./helpers/inventory";
import { runTag } from "./helpers/users";

const b = es.views.bulk;
const tag = runTag();
const COUNT = 55;

const isMobile = (page: Page) => (page.viewportSize()?.width ?? 1280) < 768;
const fill = (text: string, values: Record<string, string | number>) =>
  Object.entries(values).reduce(
    (out, [name, value]) => out.replace(`{${name}}`, String(value)),
    text,
  );
/** The "other" branch of an ICU plural, with the count. */
const other = (icu: string, count: number) =>
  (/other \{([^}]*)\}/.exec(icu)?.[1] ?? "").replace("#", String(count));
const one = (icu: string) => (/one \{([^}]*)\}/.exec(icu)?.[1] ?? "").replace("#", "1");

async function bulkAction(page: Page, label: string): Promise<void> {
  await page.getByRole("button", { name: b.toolbar.action }).click();
  await page.getByRole("menuitem", { name: label }).click();
}

/** The preview: the counts, the typed count when more than 50, then apply. */
async function confirmPreview(page: Page, count: number, changes = count): Promise<void> {
  const preview = page.getByRole("dialog", { name: b.preview.title });
  await expect(preview.getByTestId("preview-counts")).toHaveText(
    `${count === 1 ? one(b.preview.counts.split(" · ")[0] as string) : other(b.preview.counts.split(" · ")[0] as string, count)} · ${changes === 1 ? "1 cambio" : `${changes} cambios`}`,
  );
  const apply = preview.getByRole("button", {
    name: count === 1 ? one(b.preview.apply) : other(b.preview.apply, count),
  });
  if (count > 50) {
    await expect(apply).toBeDisabled();
    await preview.getByLabel(fill(b.preview.typeCount, { count })).fill(String(count - 1));
    await expect(apply).toBeDisabled();
    await preview.getByLabel(fill(b.preview.typeCount, { count })).fill(String(count));
  }
  await apply.click();
  await expect(preview).toBeHidden({ timeout: 60_000 });
}

test.afterAll(async () => {
  await removeInventoryRows(tag);
  await closeInventoryDb();
  await closeHelpers();
});

test.describe("the bulk editor", () => {
  test.describe.configure({ timeout: 240_000 });

  test("by filter: +10 %, round to .99, undo from the history", async ({ page }) => {
    test.skip(isMobile(page), "the grid's run; the list has its own below");
    const { categoryId, ids } = await seedCategoryProducts(`Camisetas ${tag}`, COUNT, 1000);
    await signIn(page, demoUser("warehouse"));
    // From the products list: the page selected, then all matching, opened in the bulk editor.
    await page.goto(`/inventory/products?f[category][in]=${categoryId}`);
    await page.getByRole("checkbox", { name: es.views.list.selectPage }).click();
    await page
      .getByRole("button", { name: fill(es.views.list.selectAllMatching, { total: COUNT }) })
      .click();
    await page.getByRole("link", { name: es.views.list.openBulk }).click();
    await expect(page.getByRole("heading", { level: 1, name: invEs.bulk.title })).toBeVisible();
    await expect(page.getByRole("grid")).toHaveAttribute("aria-rowcount", String(COUNT + 1));

    // All matching the filter (decided on the server), +10 %.
    await expect(page.getByTestId("selection-summary")).toHaveText(
      fill(b.toolbar.allSelected, { total: COUNT }),
    );
    await bulkAction(page, b.ops.percent);
    const dialog = page.getByRole("dialog", { name: b.ops.percent });
    await dialog
      .getByLabel(b.dialog.field)
      .selectOption({ label: invEs.product.fields.sale_price });
    await dialog.getByLabel(b.dialog.percent).fill("10");
    await dialog.getByRole("button", { name: b.dialog.preview }).click();
    const preview = page.getByRole("dialog", { name: b.preview.title });
    await expect(preview.getByText("10,00 €").first()).toBeVisible();
    await expect(preview.getByText("11,00 €").first()).toBeVisible();
    await confirmPreview(page, COUNT);
    await expect(
      page.getByRole("dialog").filter({ hasText: other(b.result.applied, COUNT) }),
    ).toBeVisible();
    await expect.poll(async () => [...new Set((await salePrices(ids)).values())]).toEqual([1100]);

    // Round to .99: the selection stays after an apply.
    await expect(page.getByTestId("selection-summary")).toHaveText(
      fill(b.toolbar.allSelected, { total: COUNT }),
    );
    await bulkAction(page, b.ops.round);
    const round = page.getByRole("dialog", { name: b.ops.round });
    await round.getByLabel(b.dialog.ending).selectOption({ label: b.endings["99"] });
    await round.getByRole("button", { name: b.dialog.preview }).click();
    await expect(preview.getByText("11,99 €").first()).toBeVisible();
    await confirmPreview(page, COUNT);
    await expect.poll(async () => [...new Set((await salePrices(ids)).values())]).toEqual([1199]);
    // This run's rounding: other tests by the same person may add newer rows to the history.
    const rounding = await lastOperationOf(ids[0] as string);
    if (!rounding) throw new Error("no operation for the rounding");

    // The history lists it; its Undo puts every price back.
    await page.getByRole("link", { name: b.toolbar.history }).click();
    await expect(page.getByRole("heading", { level: 1, name: b.history.title })).toBeVisible();
    const latest = page.locator(`tbody tr[data-operation="${rounding}"]`);
    // What the operation did, not only which field (user testing L).
    await expect(latest).toContainText(
      fill(b.summaries.round, { fields: invEs.product.fields.sale_price, ending: "99" }),
    );
    await expect(latest).toContainText(String(COUNT));
    await latest.getByRole("button", { name: b.history.undo }).click();
    const undo = page.getByRole("dialog", { name: es.views.undo.title });
    await expect(undo.getByText(es.views.undo.overwriteWarning)).toBeVisible();
    await undo.getByRole("button", { name: other(es.views.undo.apply, COUNT) }).click();
    await expect.poll(async () => [...new Set((await salePrices(ids)).values())]).toEqual([1100]);
    await page.reload();
    await expect(latest).toContainText(es.audit.statuses.undone);
  });

  test("keyboard only: three cells, an invalid one reverted, Ctrl+Enter, apply", async ({
    page,
  }) => {
    test.skip(isMobile(page), "the grid is the desktop's");
    const { categoryId, ids } = await seedCategoryProducts(`Gorras ${tag}`, 3, 1500);
    await signIn(page, demoUser("warehouse"));
    await page.goto(`/inventory/bulk-editor?f[category][in]=${categoryId}`);
    const grid = page.getByRole("grid");
    await expect(grid).toHaveAttribute("aria-rowcount", "4");
    // The first price cell (row 0, column 3: selection, SKU, name, price).
    await page.locator("#grid-cell-0-3").focus();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Control+a");
    await page.keyboard.type("12,50");
    await page.keyboard.press("Enter");
    // Enter moved down: typing starts an edit with that character.
    await page.keyboard.type("13");
    await page.keyboard.press("Tab");
    // Tab committed and moved to the cost of the same row.
    await page.keyboard.type("4");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("pending-summary")).toHaveText(
      `${other(b.pending.bar.split(" en ")[0] as string, 3)} en ${other(b.pending.bar.split(" en ")[1] as string, 2)}`,
    );
    await expect(page.locator("[data-pending]")).toHaveCount(3);

    // An invalid value blocks the review; Ctrl+Z reverts it.
    await page.locator("#grid-cell-2-3").focus();
    await page.keyboard.type("abc");
    await page.keyboard.press("Enter");
    await expect(page.locator("#grid-cell-2-3")).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByText(one(b.pending.invalid).split(":")[0] as string)).toBeVisible();
    await page.locator("#grid-cell-1-3").focus();
    await page.keyboard.press("Control+z");
    await expect(page.locator("#grid-cell-2-3")).not.toHaveAttribute("aria-invalid", "true");

    await page.keyboard.press("Control+Enter");
    await confirmPreview(page, 2, 3);
    await expect(page.locator("[data-pending]")).toHaveCount(0);
    await expect.poll(async () => (await productValues(ids[0] as string))?.sale_price).toBe("1250");
    await expect
      .poll(async () => await productValues(ids[1] as string))
      .toMatchObject({
        sale_price: "1300",
        cost: "400",
      });
  });

  test("pending edits lock the page: Back asks, navigation waits, Discard and Apply release", async ({
    page,
  }) => {
    test.skip(isMobile(page), "cell edits are the grid's");
    const { categoryId, ids } = await seedCategoryProducts(`Bufandas ${tag}`, 3, 1500);
    await signIn(page, demoUser("warehouse"));
    const sidebar = page.getByRole("navigation", { name: es.shell.nav.label });
    const products = sidebar.getByRole("link", { name: invEs.menu.products, exact: true });
    const productsHeading = page.getByRole("heading", { level: 1, name: invEs.product.plural });
    const leave = page.getByRole("dialog", { name: b.leave.title });
    // Products, then the editor: Back has somewhere to go.
    await page.goto("/inventory/products");
    await expect(productsHeading).toBeVisible();
    await page.goto(`/inventory/bulk-editor?f[category][in]=${categoryId}`);
    await expect(page.getByRole("grid")).toHaveAttribute("aria-rowcount", "4");
    const here = page.url();
    /** Whether the current history entry is the lock's sentinel (core/ui/leave-guard.ts). */
    const onSentinel = () =>
      page.evaluate(
        () => (history.state as Record<string, unknown> | null)?.__woodooPendingLock === true,
      );
    const edit = async () => {
      await page.locator("#grid-cell-0-3").focus();
      await page.keyboard.type("20");
      await page.keyboard.press("Enter");
      await expect(page.locator("[data-pending]")).toHaveCount(1);
    };
    await edit();

    // Back stays on the page and asks; staying keeps the edit.
    await page.goBack();
    await expect(leave).toBeVisible();
    await expect(leave).toContainText(b.leave.text);
    expect(page.url()).toBe(here);
    await leave.getByRole("button", { name: b.leave.stay }).click();
    await expect(leave).toBeHidden();
    expect(page.url()).toBe(here);
    await expect(page.locator("[data-pending]")).toHaveCount(1);

    // The app's navigation is disabled: muted, the progress cursor, out of the tab order, the
    // reason as title; a click does not navigate. (`force`: Playwright waits for enabled targets.)
    await expect(products).toHaveAttribute("aria-disabled", "true");
    await expect(products).toHaveAttribute("tabindex", "-1");
    await expect(products).toHaveAttribute("title", es.views.leaveGuard.cue);
    expect(await products.evaluate((link) => getComputedStyle(link).cursor)).toBe("progress");
    await products.click({ force: true });
    await expect(leave).toBeHidden();
    expect(page.url()).toBe(here);
    await expect(page.locator("[data-pending]")).toHaveCount(1);
    // So are the editor's own address-changing controls.
    await expect(page.getByRole("searchbox", { name: es.views.list.searchLabel })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    await expect(page.getByRole("link", { name: b.toolbar.history })).toHaveAttribute(
      "aria-disabled",
      "true",
    );

    // Discard (the pending bar's way out) lifts the lock: the link works again.
    await page.getByRole("button", { name: b.pending.discard, exact: true }).click();
    await page
      .getByRole("dialog", { name: b.pending.discardTitle })
      .getByRole("button", { name: b.pending.discardConfirm })
      .click();
    await expect(page.locator("[data-pending]")).toHaveCount(0);
    await expect(products).not.toHaveAttribute("aria-disabled");
    expect(await products.evaluate((link) => getComputedStyle(link).cursor)).not.toBe("progress");
    // The sentinel went with the edits: the page is on its own entry again.
    await expect.poll(onSentinel).toBe(false);
    await products.click();
    await expect(productsHeading).toBeVisible();
    // The router writes the address after it shows the page: Back must start from there.
    await expect(page).toHaveURL(/\/inventory\/products$/);

    // Back to the editor, an edit, and Apply: the lock goes, no history entry is left behind.
    await page.goBack();
    await expect(page.getByRole("grid")).toHaveAttribute("aria-rowcount", "4");
    await edit();
    expect(await onSentinel()).toBe(true);
    await page.keyboard.press("Control+Enter");
    await confirmPreview(page, 1);
    await expect(page.locator("[data-pending]")).toHaveCount(0);
    await expect(products).not.toHaveAttribute("aria-disabled");
    await expect.poll(async () => (await productValues(ids[0] as string))?.sale_price).toBe("2000");
    await expect.poll(onSentinel).toBe(false);
    // One Back leaves the editor, asking nothing: no entry was left in between.
    await page.goBack();
    await expect(productsHeading).toBeVisible();
    await expect(leave).toBeHidden();
  });

  test("records changed after the preview: refused, a new preview applies", async ({ page }) => {
    test.skip(isMobile(page), "the grid's run");
    const { categoryId, ids } = await seedCategoryProducts(`Guantes ${tag}`, 2, 1000);
    await signIn(page, demoUser("warehouse"));
    await page.goto(`/inventory/bulk-editor?f[category][in]=${categoryId}`);
    await expect(page.getByRole("grid")).toHaveAttribute("aria-rowcount", "3");
    await page.getByRole("button", { name: fill(b.toolbar.selectAll, { total: 2 }) }).click();
    await bulkAction(page, b.ops.percent);
    const dialog = page.getByRole("dialog", { name: b.ops.percent });
    await dialog
      .getByLabel(b.dialog.field)
      .selectOption({ label: invEs.product.fields.sale_price });
    await dialog.getByLabel(b.dialog.percent).fill("10");
    await dialog.getByRole("button", { name: b.dialog.preview }).click();
    const preview = page.getByRole("dialog", { name: b.preview.title });
    await expect(preview.getByTestId("preview-counts")).toBeVisible();

    // A colleague changes a price while the preview is open: applying is refused.
    await setSalePrice(ids[0] as string, 2000);
    await preview.getByRole("button", { name: other(b.preview.apply, 2) }).click();
    await expect(preview.getByTestId("preview-error")).toHaveText(b.errors.stale);
    expect([...(await salePrices(ids)).values()].sort()).toEqual([1000, 2000]);

    // A new preview starts from the current prices, and applies.
    await preview.getByRole("button", { name: b.preview.newPreview }).click();
    await expect(preview.getByText("22,00 €").first()).toBeVisible();
    await confirmPreview(page, 2);
    await expect
      .poll(async () => [...(await salePrices(ids)).values()].sort())
      .toEqual([1100, 2200]);
  });

  test("at 360 px the grid is a list: select two, set a value @mobile", async ({ page }) => {
    test.skip(!isMobile(page), "the list is the phone's");
    const { categoryId, ids } = await seedCategoryProducts(`Calcetines ${tag}`, 4, 500);
    await signIn(page, demoUser("warehouse"));
    await page.goto(`/inventory/bulk-editor?f[category][in]=${categoryId}`);
    await expect(page.getByRole("grid")).toBeHidden();
    const list = page.locator("li[data-row]");
    await expect(list).toHaveCount(4);
    await list.nth(0).getByRole("checkbox").check();
    await list.nth(1).getByRole("checkbox").check();
    await expect(page.getByTestId("selection-summary")).toHaveText(
      fill(b.toolbar.selected, { selected: 2, total: 4 }),
    );
    await bulkAction(page, b.ops.set);
    const dialog = page.getByRole("dialog", { name: b.ops.set });
    await dialog.getByLabel(b.dialog.field).selectOption({ label: invEs.product.fields.min_stock });
    await dialog.getByLabel(b.dialog.value).fill("7");
    await dialog.getByRole("button", { name: b.dialog.preview }).click();
    await confirmPreview(page, 2);
    const stocks = await Promise.all(ids.map((id) => productValues(id)));
    expect(stocks.filter((row) => row?.min_stock === "7.000")).toHaveLength(2);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test("a person without the bulk right gets the refused state", async ({ page }) => {
    await signIn(page, demoUser("sales"));
    await page.goto("/inventory/bulk-editor");
    await expect(page.getByRole("alert").filter({ hasText: es.views.denied.title })).toBeVisible();
    await expect(page.getByRole("grid")).toHaveCount(0);
    await expect(
      page.getByRole("navigation", { name: es.shell.nav.label }).getByRole("link", {
        name: invEs.menu.bulkEditor,
      }),
    ).toHaveCount(0);
  });
});
