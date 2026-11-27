// No CSP violation, console error or failed request on the invoicing pages (DIRECTRICES 14.7,
// docs/design.md 4.2): the `prod` project runs this against a production build, where styles need
// the nonce. As the manager, on the seeded invoices (nothing is changed): the list, a draft with its
// "Issue invoice" question (answered "Back"), its Lines tab with the line dialog (closed), and an
// issued invoice.
import { expect, test, type Page } from "@playwright/test";

import invEs from "../modules/invoicing/i18n/es.json";

import { closeHelpers, demoUser, signIn } from "./helpers/auth";
import { seededInvoices } from "./helpers/invoicing";

const l = invEs.lines;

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

test("the invoicing pages raise no CSP violation and no console error", async ({ page }) => {
  test.setTimeout(120_000);
  const problems = await watch(page);
  await signIn(page, demoUser("manager"));

  await page.goto("/invoicing/invoices");
  await expect(page.getByRole("heading", { level: 1, name: invEs.invoice.plural })).toBeVisible();

  await page.goto(`/invoicing/invoices/${seededInvoices.draft}?tab=lines`);
  await expect(page.locator("tr[data-line]")).toHaveCount(1);
  await page.getByRole("button", { name: l.add }).click();
  const dialog = page.getByRole("dialog", { name: l.addTitle });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: l.cancel }).click();
  await expect(dialog).toBeHidden();
  await page.getByRole("button", { name: invEs.issue.action }).click();
  const issue = page.getByRole("dialog", { name: invEs.issue.title });
  await expect(issue.getByTestId("issue-total")).toBeVisible();
  await issue.getByRole("button", { name: invEs.issue.back }).click();
  await expect(issue).toBeHidden();

  await page.goto(`/invoicing/invoices/${seededInvoices.issued}`);
  await expect(page.getByText(invEs.locks.issued)).toBeVisible();

  expect(problems).toEqual([]);
});
