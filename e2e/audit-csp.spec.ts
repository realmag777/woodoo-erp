// No CSP violation, console error or failed request on the audit page (DIRECTRICES 14.7,
// docs/design.md 4.2): the `prod` project runs this against a production build, where styles need
// the nonce. It opens the filters with the date picker's calendar (react-day-picker), an entry's
// drawer, and toggles the list density. Changes only this browser's cookies, never shared data.
import { expect, test, type Page } from "@playwright/test";

import es from "../messages/es.json";

import { closeHelpers, demoUser, signIn } from "./helpers/auth";

const v = es.views;
const a = es.audit;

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
  await closeHelpers();
});

test("the audit page, its date picker and its drawer raise no CSP violation", async ({ page }) => {
  // The prod project is desktop; at 360 px the same parts run in audit.spec.ts (dev server).
  test.skip(
    (page.viewportSize()?.width ?? 1280) < 768,
    "the table and the popover exist from 768 px",
  );
  test.setTimeout(120_000);
  const problems = await watch(page);
  await signIn(page, demoUser("admin"));
  await page.goto("/settings/audit");
  await expect(
    page.getByRole("heading", { level: 1, name: es.settings.sections.audit.title }),
  ).toBeVisible();

  // Filters with the calendar open.
  await page
    .getByRole("button", { name: new RegExp(`^${v.filters.button}`) })
    .first()
    .click();
  const filters = page.getByRole("dialog", { name: v.filters.title });
  const calendarButton = filters.getByRole("button", {
    name: v.datePicker.open.replace("{field}", `${a.filters.time} (${v.filters.from})`),
  });
  // On a busy machine the popover may not be interactive yet on the first click: retried until
  // the calendar shows (a second click on an open one closes it, so each try checks first).
  await expect(async () => {
    if (!(await page.getByRole("grid").isVisible())) await calendarButton.click();
    await expect(page.getByRole("grid")).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("grid")).toBeHidden();
  await filters.getByRole("button", { name: v.filters.apply }).click();
  await expect(page).toHaveURL(/time/);

  // An entry's drawer, then back.
  await page.goto("/settings/audit");
  await page.locator("table tbody tr").first().getByRole("link").first().click();
  const drawer = page.getByRole("dialog", { name: a.drawer.title });
  await expect(drawer).toBeVisible();
  await drawer.getByRole("button", { name: es.common.close }).click();
  await expect(drawer).toBeHidden();

  // The density toggle (a server action and a data attribute).
  await page.getByRole("button", { name: v.list.compact }).click();
  await expect(page.locator("html")).toHaveAttribute("data-density", "compact");
  await page.getByRole("button", { name: v.list.compact }).click();
  await expect(page.locator("html")).toHaveAttribute("data-density", "comfortable");

  expect(problems).toEqual([]);
});
