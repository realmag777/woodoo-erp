// The dashboard of the demo company (stage 9a; docs/design.md 11.6, DIRECTRICES 5.2, 5.5): the
// admin gets every widget — revenue this month and what is still due (invoicing), open deals and
// "My overdue activities" (crm), low stock (inventory) and the core's "Recent operations", whose
// rows open the operation in the audit log; the seeded history names its AI client and its online
// shop by their keys there. Sales people see no operations, the warehouse only low stock. On the
// phone (360 px) the widgets stack in one column without sideways scrolling. Reads only.
import { expect, test, type Page } from "@playwright/test";

import es from "../messages/es.json";
import crmEs from "../modules/crm/i18n/es.json";

import { closeHelpers, demoUser, signIn } from "./helpers/auth";

const d = es.shell.dashboard;
const admin = demoUser("admin");

test.afterAll(async () => {
  await closeHelpers();
});

const heading = (page: Page, name: string) => page.getByRole("heading", { level: 2, name });

async function noHorizontalScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

test("the admin sees every widget; an operation opens in the audit log", async ({ page }) => {
  test.setTimeout(90_000);
  await signIn(page, admin);
  const grid = page.getByRole("region", { name: d.widgets });
  for (const id of [
    "widget-revenue",
    "widget-receivables",
    "widget-low-stock",
    "widget-recent-ops",
  ]) {
    await expect(grid.getByTestId(id)).toBeVisible();
  }
  await expect(heading(page, crmEs.widgets.openDeals.title)).toBeVisible();
  await expect(heading(page, crmEs.widgets.myOverdue.title)).toBeVisible();
  await expect(page.getByText(d.widgetError)).toHaveCount(0);
  await noHorizontalScroll(page);

  // Recent operations: at most five, each a link to its operation in the audit log.
  const recent = grid.getByTestId("widget-recent-ops");
  await expect(recent.getByRole("heading", { name: d.recent.title })).toBeVisible();
  const rows = recent.getByRole("listitem");
  await expect(rows.first()).toBeVisible();
  expect(await rows.count()).toBeLessThanOrEqual(5);
  const first = rows.first().getByRole("link");
  const href = await first.getAttribute("href");
  expect(href).toMatch(/^\/settings\/audit\?f\[operation\]\[eq\]=[0-9a-f-]{36}$/);
  await first.click();
  await expect(
    page.getByRole("heading", { level: 1, name: es.settings.sections.audit.title }),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/settings\/audit\?f(%5B|\[)operation/);

  // The seeded history: the AI client and the online shop by their keys and owners.
  const keys = [
    ["Claude de Lucía", "agent", admin.displayName],
    ["Tienda online", "integration", demoUser("sales").displayName],
  ] as const;
  for (const [key, actor, owner] of keys) {
    await page.goto(`/settings/audit?q=${encodeURIComponent(key)}&f[actor][in]=${actor}`);
    const who = es.audit.keyOf.replace("{key}", key).replace("{person}", owner);
    await expect(
      page.getByRole("main").getByText(who).filter({ visible: true }).first(),
    ).toBeVisible();
  }

  // Back on the dashboard by its link: the audit log's own link is there too.
  await page.goto("/");
  await expect(recent.getByRole("link", { name: d.recent.viewAll })).toHaveAttribute(
    "href",
    "/settings/audit",
  );
});

test("each role sees only the widgets of what it may read", async ({ page }) => {
  test.setTimeout(90_000);
  await signIn(page, demoUser("sales"));
  const grid = page.getByRole("region", { name: d.widgets });
  await expect(grid.getByTestId("widget-revenue")).toBeVisible();
  await expect(heading(page, crmEs.widgets.openDeals.title)).toBeVisible();
  await expect(grid.getByTestId("widget-recent-ops")).toHaveCount(0);

  await page.context().clearCookies();
  await signIn(page, demoUser("warehouse"));
  await expect(grid.getByTestId("widget-low-stock")).toBeVisible();
  for (const id of ["widget-revenue", "widget-receivables", "widget-recent-ops"]) {
    await expect(grid.getByTestId(id)).toHaveCount(0);
  }
  await expect(heading(page, crmEs.widgets.openDeals.title)).toHaveCount(0);
});

test("on the phone the widgets stack in one column", { tag: "@mobile" }, async ({ page }) => {
  await signIn(page, admin);
  const grid = page.getByRole("region", { name: d.widgets });
  const cards = ["widget-revenue", "widget-receivables", "widget-low-stock", "widget-recent-ops"];
  for (const id of cards) await expect(grid.getByTestId(id)).toBeVisible();
  await noHorizontalScroll(page);
  if ((page.viewportSize()?.width ?? 1280) >= 768) return;
  // One column: every card starts at the same left edge and spans the grid.
  const box = await grid.boundingBox();
  for (const id of cards) {
    const card = await grid.getByTestId(id).boundingBox();
    expect(Math.round(card?.x ?? -1), id).toBe(Math.round(box?.x ?? -2));
    expect(Math.round(card?.width ?? 0), id).toBe(Math.round(box?.width ?? -1));
  }
});
