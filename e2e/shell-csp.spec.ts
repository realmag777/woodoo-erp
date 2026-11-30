// No CSP violation, console error or failed request in the app shell (DIRECTRICES 14.7,
// docs/design.md 4.2): the `prod` project runs this against a production build, where styles
// need the nonce. It opens every part of the shell — sidebar, tooltips, menus, the notifications
// popover, the command palette with a record search, the theme switch — and the dashboard and
// not-found states. Changes only this browser's cookies (theme, sidebar), never shared data.
import { randomUUID } from "node:crypto";

import { expect, test, type Page } from "@playwright/test";

import es from "../messages/es.json";

import { closeHelpers, demoUser, signIn, userMenuButton } from "./helpers/auth";

const sh = es.shell;

async function watch(page: Page): Promise<string[]> {
  const problems: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") problems.push(message.text());
  });
  page.on("pageerror", (error) => problems.push(error.message));
  page.on("response", (response) => {
    if (response.status() >= 400 && !response.url().includes("/settings/users/")) {
      problems.push(`${response.status()} ${response.url()}`);
    }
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

test("the shell raises no CSP violation and no console error", async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 1280) < 1024, "the top bar menus exist from 1024 px");
  test.setTimeout(120_000);
  const problems = await watch(page);
  await signIn(page, demoUser("admin"));
  // The dashboard's widgets (the crm module's, since stage 3b).
  await expect(page.getByRole("region", { name: sh.dashboard.widgets })).toBeVisible();

  // Top bar menus and the notifications popover.
  await page.getByRole("button", { name: es.common.language }).click();
  await expect(page.getByRole("menuitemradio", { name: "English" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: es.common.theme.label }).click();
  await page.getByRole("menuitemradio", { name: es.common.theme.dark }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: sh.notifications.label }).click();
  // The popover (the demo admin has a mention from the seed, so its list may not be empty).
  await expect(page.getByRole("heading", { name: sh.notifications.title })).toBeVisible();
  await page.keyboard.press("Escape");
  await userMenuButton(page).click();
  await expect(page.getByRole("menuitem", { name: sh.user.profile })).toBeVisible();
  // The build's commit, baked in by next.config.ts ("WooDoo · 8c81f02", maybe with a note).
  await expect(page.getByTestId("build-version")).toHaveText(/^WooDoo · [0-9a-f]{7}/);
  await page.keyboard.press("Escape");

  // The palette with a record search.
  await page.keyboard.press("Control+k");
  await page.keyboard.type(demoUser("manager").displayName.split(" ")[0] as string);
  await expect(
    page.getByRole("option", { name: new RegExp(`^${demoUser("manager").displayName}`) }),
  ).toBeVisible();
  await page.keyboard.press("Escape");

  // The rail with its tooltips, and back.
  await page.getByRole("button", { name: sh.nav.collapse }).click();
  await page
    .getByRole("navigation", { name: sh.nav.label })
    .getByRole("link", { name: sh.menu.settings })
    .hover();
  await expect(page.getByText(sh.menu.settings, { exact: true }).last()).toBeVisible();
  await page.getByRole("button", { name: sh.nav.expand }).press("Enter");
  await expect(page.locator("aside[data-state]")).toHaveAttribute("data-state", "expanded");

  // Pages inside the shell: Settings and a record that does not exist.
  await page.goto("/settings/users");
  await expect(
    page.getByRole("heading", { level: 1, name: es.settings.sections.users.title }),
  ).toBeVisible();
  await page.goto(`/settings/users/${randomUUID()}`);
  await expect(page.getByRole("heading", { level: 1, name: es.notFound.title })).toBeVisible();

  expect(problems).toEqual([]);
});

test("the drawer and the palette at 360 px raise no CSP violation", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 360, height: 740 });
  const problems = await watch(page);
  await signIn(page, demoUser("admin"));
  await page.getByRole("button", { name: sh.nav.open }).click();
  await expect(page.getByRole("dialog", { name: sh.nav.title })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: sh.search.open }).click();
  await expect(page.getByRole("dialog", { name: sh.palette.title })).toBeVisible();
  await page.keyboard.press("Escape");
  await userMenuButton(page).click();
  await page.getByRole("menuitemradio", { name: es.common.theme.light }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  expect(problems).toEqual([]);
});
