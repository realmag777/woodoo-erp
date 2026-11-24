// Password reset end to end through the local Mailpit (brief 2.2b): request → e-mail → link →
// new password → sign in with it → the old one fails. Uses a throw-away user per test, so the
// demo users keep their password.
import { expect, test, type Page } from "@playwright/test";

import es from "../messages/es.json";

import {
  clearAuthLimits,
  field,
  forgedResetPath,
  closeHelpers,
  createTempUser,
  deleteTempUser,
  demoPassword,
  freshPassword,
  loginTexts,
  submitLogin,
  type TempUser,
} from "./helpers/auth";
import { chooseSpanish } from "./helpers/guest-language";
import { latestMailTo, linkIn } from "./helpers/mailpit";

let user: TempUser | undefined;

test.afterEach(async () => {
  await deleteTempUser(user);
  user = undefined;
});
test.afterAll(closeHelpers);

const greeting = (name: string) => es.auth.home.greeting.replace("{name}", name);
const newPasswordLabel = es.auth.reset.password;
const confirmLabel = es.auth.reset.confirm;

test("a user resets the password from the e-mail link and signs in with it", async ({
  page,
  baseURL,
}) => {
  user = await createTempUser("reset", demoPassword);
  await clearAuthLimits(user.email);

  await page.goto("/login");
  await page.getByRole("link", { name: es.auth.login.forgot }).click();
  await expect(page).toHaveURL(/\/forgot-password$/);
  await field(page, loginTexts.email).fill(user.email);
  await page.getByRole("button", { name: es.auth.forgot.submit }).click();
  await expect(page.getByTestId("form-alert")).toHaveText(es.auth.forgot.sent);

  const html = await latestMailTo(user.email);
  expect(html.replace(/\s+/g, " ")).toContain(es.email.recovery.intro);
  const link = linkIn(html, "/reset-password");
  expect(link.startsWith(`${baseURL}/reset-password?token_hash=`)).toBe(true);
  expect(link).toContain("type=recovery");

  await page.goto(link);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(es.auth.reset.title);

  // Wrong input first: the confirmation does not match.
  const chosen = freshPassword();
  await field(page, newPasswordLabel).fill(chosen);
  await field(page, confirmLabel).fill(`${chosen}x`);
  await page.getByRole("button", { name: es.auth.reset.submit }).click();
  await expect(page.getByText(es.validation.passwordMismatch)).toBeVisible();

  await field(page, confirmLabel).fill(chosen);
  await page.getByRole("button", { name: es.auth.reset.submit }).click();
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole("region").getByText(es.auth.notices.passwordUpdated)).toBeVisible();

  // The old password no longer works…
  await submitLogin(page, user.email, demoPassword);
  await expect(page.getByTestId("form-alert")).toHaveText(es.auth.errors.invalidCredentials);

  // …the new one does.
  await submitLogin(page, user.email, chosen);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(greeting(user.displayName));

  // The link works once only.
  await page.context().clearCookies();
  await chooseSpanish(page.context());
  await page.goto(link);
  await field(page, newPasswordLabel).fill(freshPassword());
  await field(page, confirmLabel).fill(await field(page, newPasswordLabel).inputValue());
  await page.getByRole("button", { name: es.auth.reset.submit }).click();
  await expect(page.getByTestId("form-alert")).toContainText(es.auth.errors.linkInvalid);
});

test("a new password must meet the policy", async ({ page }) => {
  await page.goto(forgedResetPath());
  await field(page, newPasswordLabel).fill("corta1");
  await field(page, newPasswordLabel).blur();
  await expect(page.getByText(es.validation.passwordTooShort.replace("{min}", "12"))).toBeVisible();

  await field(page, newPasswordLabel).fill("solamenteletras");
  await field(page, newPasswordLabel).blur();
  await expect(page.getByText(es.validation.passwordLettersAndDigits)).toBeVisible();
});

test("a forged reset token is refused", async ({ page }) => {
  await clearAuthLimits();
  await page.goto(forgedResetPath(22));
  const chosen = freshPassword();
  await field(page, newPasswordLabel).fill(chosen);
  await field(page, confirmLabel).fill(chosen);
  await page.getByRole("button", { name: es.auth.reset.submit }).click();
  await expect(page.getByTestId("form-alert")).toContainText(es.auth.errors.linkInvalid);
});

/** Asks for a reset e-mail for `email` through the form and returns the link in it. */
async function requestResetLink(page: Page, email: string): Promise<string> {
  await clearAuthLimits(email);
  await page.goto("/forgot-password");
  await field(page, loginTexts.email).fill(email);
  await page.getByRole("button", { name: es.auth.forgot.submit }).click();
  await expect(page.getByTestId("form-alert")).toHaveText(es.auth.forgot.sent);
  return linkIn(await latestMailTo(email), "/reset-password");
}

test("a password that breaks the policy is refused on the server without spending the link", async ({
  page,
}) => {
  user = await createTempUser("reset-policy", demoPassword);
  const link = await requestResetLink(page, user.email);

  // The client check would stop a weak password before it is sent, so the request is changed
  // on the way: the form sends a valid password, the server receives a weak one and must refuse
  // it before it verifies (and so spends) the link's token.
  await page.goto(link);
  const accepted = freshPassword();
  const weak = "corta1";
  await page.route(
    "**/reset-password*",
    async (route) => {
      const request = route.request();
      if (request.method() !== "POST") return route.continue();
      await route.continue({ postData: (request.postData() ?? "").split(accepted).join(weak) });
    },
    { times: 1 },
  );
  await field(page, newPasswordLabel).fill(accepted);
  await field(page, confirmLabel).fill(accepted);
  await page.getByRole("button", { name: es.auth.reset.submit }).click();
  await expect(page.getByText(es.validation.passwordTooShort.replace("{min}", "12"))).toBeVisible();
  await expect(page.getByTestId("form-alert")).toHaveCount(0);
  await expect(field(page, newPasswordLabel)).toBeVisible();
  await page.unrouteAll();

  // The same link still works: the token was not verified, so not spent.
  const chosen = freshPassword();
  await page.goto(link);
  await field(page, newPasswordLabel).fill(chosen);
  await field(page, confirmLabel).fill(chosen);
  await page.getByRole("button", { name: es.auth.reset.submit }).click();
  await expect(page).toHaveURL(/\/login$/);
  await submitLogin(page, user.email, chosen);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(greeting(user.displayName));
});

test("a refusal after the link is spent asks for a new link, without the form", async ({
  page,
}) => {
  user = await createTempUser("reset-same", demoPassword);
  const link = await requestResetLink(page, user.email);

  // The old password again: Supabase Auth refuses it only after the token is verified.
  await page.goto(link);
  await field(page, newPasswordLabel).fill(demoPassword);
  await field(page, confirmLabel).fill(demoPassword);
  await page.getByRole("button", { name: es.auth.reset.submit }).click();

  await expect(page.getByTestId("form-alert")).toHaveText(es.auth.errors.resetSameAsOld);
  await expect(field(page, newPasswordLabel)).toHaveCount(0);
  await expect(page.getByRole("button", { name: es.auth.reset.submit })).toHaveCount(0);
  await page.getByRole("link", { name: es.auth.reset.requestNew }).click();
  await expect(page).toHaveURL(/\/forgot-password$/);
});
