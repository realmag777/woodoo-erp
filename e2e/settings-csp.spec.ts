// No CSP violation, console error or hydration mismatch on the Settings pages of 2.6a
// (DIRECTRICES 14.7, docs/design.md 4.2): the `prod` project runs this against a production
// build, where styles need the nonce. It only looks and opens controls — no save — but it takes
// its turn on the shared settings row (helpers/settings.ts), so a logo another test is replacing
// at that moment cannot show up as a failed image load.
import { expect, test, type Page } from "@playwright/test";

import es from "../messages/es.json";
import crmEs from "../modules/crm/i18n/es.json";

import { closeHelpers, demoUser, signIn } from "./helpers/auth";
import { lockSettings, unlockSettings } from "./helpers/settings";

const s = es.settings;

async function watch(page: Page): Promise<string[]> {
  const problems: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") problems.push(message.text());
  });
  page.on("pageerror", (error) => problems.push(error.message));
  // Which resource failed, when one does.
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

test.beforeAll(async () => {
  test.setTimeout(600_000);
  await lockSettings();
});

test.afterAll(async () => {
  await unlockSettings();
  await closeHelpers();
});

test("the Settings sections raise no CSP violation and no console error", async ({ page }) => {
  test.setTimeout(90_000);
  const problems = await watch(page);
  await signIn(page, demoUser("admin"));

  await page.goto("/settings");
  await expect(page.getByRole("heading", { level: 1, name: s.title })).toBeVisible();

  await page.goto("/settings/profile");
  await expect(
    page.getByRole("heading", { level: 1, name: s.sections.profile.title }),
  ).toBeVisible();
  await page
    .getByRole("combobox", { name: new RegExp(`^${es.models.core_user.fields.locale}`) })
    .click();
  await expect(page.getByRole("option", { name: "English" })).toBeVisible();
  await page.keyboard.press("Escape");

  await page.goto("/settings/company");
  await expect(
    page.getByRole("heading", { level: 1, name: s.sections.company.title }),
  ).toBeVisible();
  await page
    .getByRole("combobox", { name: new RegExp(`^${es.models.core_settings.fields.country}`) })
    .click();
  await expect(page.getByRole("option").first()).toBeVisible();
  await page.keyboard.press("Escape");

  await page.goto("/settings/languages");
  await expect(
    page.getByRole("heading", { level: 1, name: s.sections.languages.title }),
  ).toBeVisible();

  await page.goto("/settings/taxes");
  await page.getByRole("button", { name: s.taxes.add }).click();
  await expect(page.getByRole("radio").first()).toBeVisible();

  await page.goto("/settings/invoice-series");
  await page.getByRole("button", { name: s.invoiceSeries.add }).click();
  await expect(page.getByRole("switch").first()).toBeVisible();

  // The module manager lists the installed modules (crm since stage 3), each with its switch.
  await page.goto("/settings/modules");
  await expect(
    page.getByRole("switch", { name: s.modules.switch.replace("{name}", crmEs.module.name) }),
  ).toBeVisible();

  expect(problems).toEqual([]);
});
