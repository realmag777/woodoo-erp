import { expect, test } from "@playwright/test";

import es from "../messages/es.json";

import { closeHelpers, demoUser, signIn } from "./helpers/auth";

test.afterAll(closeHelpers);

test("the home page sends guests to sign-in, which renders without console errors", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(error.message));

  const response = await page.goto("/");

  expect(response?.status()).toBe(200);
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(es.auth.login.title);
  await expect(page).toHaveTitle(`${es.auth.login.title} · ${es.common.appName}`);
  await expect(page.locator("html")).toHaveAttribute("lang", "es");
  expect(errors).toEqual([]);
});

test("an unknown URL asks a guest to sign in, and is a 404 page once signed in", async ({
  page,
}) => {
  // Deny by default (core/auth/proxy-routes.ts): a guest never learns which pages exist.
  const guest = await page.goto("/this-page-does-not-exist");
  expect(guest?.status()).toBe(200);
  await expect(page).toHaveURL(/\/login\?next=%2Fthis-page-does-not-exist$/);

  await signIn(page, demoUser("admin"), "/login");
  const response = await page.goto("/this-page-does-not-exist");

  expect(response?.status()).toBe(404);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(es.notFound.title);
  await expect(page.getByText(es.notFound.text)).toBeVisible();
});
