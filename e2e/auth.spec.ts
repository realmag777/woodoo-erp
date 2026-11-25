// Sign-in, sign-out and session handling (DIRECTRICES 14.3, 5.2, 5.3, 8.2; brief 2.2b).
// Runs on the desktop and mobile (360 px) projects, in Spanish unless a test switches language.
import { expect, test, type Page } from "@playwright/test";

import en from "../messages/en.json";
import es from "../messages/es.json";

import {
  clearAuthLimits,
  exhaustSignInLimit,
  field,
  forgedResetPath,
  closeHelpers,
  demoPassword,
  demoUser,
  demoUsers,
  loginTexts,
  signIn,
  signOut,
  submitLogin,
} from "./helpers/auth";

test.afterAll(closeHelpers);

const greeting = (name: string) => es.auth.home.greeting.replace("{name}", name);
const formAlert = (page: Page) => page.getByTestId("form-alert");

/**
 * Submits the sign-in form and waits until its answer is on screen: the server action's response
 * arrived and the submit button left its busy state. A click on a still-busy button sends
 * nothing, so the next attempt only starts once the form is ready again.
 */
async function attempt(page: Page, email: string, password: string): Promise<void> {
  const submit = page.getByRole("button", { name: loginTexts.submit });
  await expect(submit).toHaveAttribute("aria-busy", "false");
  const answered = page.waitForResponse(
    (response) => response.request().method() === "POST" && response.url().includes("/login"),
  );
  await submitLogin(page, email, password);
  await answered;
  await expect(submit).toHaveAttribute("aria-busy", "false");
}

for (const user of demoUsers) {
  test(`${user.role} (${user.email}) signs in and sees the greeting`, async ({ page }) => {
    await signIn(page, user);
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(greeting(user.displayName));
  });
}

test("a wrong password and an unknown e-mail get the same generic error", async ({ page }) => {
  const admin = demoUser("admin");
  const unknown = `nadie-${test.info().project.name}@woodoo.test`;
  await clearAuthLimits(admin.email, unknown);
  await page.goto("/login");

  await attempt(page, admin.email, `${demoPassword}-mal`);
  await expect(formAlert(page)).toHaveText(es.auth.errors.invalidCredentials);
  await expect(formAlert(page)).toHaveAttribute("role", "alert");
  await expect(formAlert(page)).toBeFocused();
  // The e-mail stays, the password is cleared.
  await expect(field(page, loginTexts.email)).toHaveValue(admin.email);
  await expect(field(page, loginTexts.password)).toHaveValue("");

  await attempt(page, unknown, demoPassword);
  await expect(formAlert(page)).toHaveText(es.auth.errors.invalidCredentials);
  await expect(page).toHaveURL(/\/login/);
});

test("an empty or malformed form shows field errors and calls nothing", async ({ page }) => {
  await page.goto("/login");
  let posted = false;
  page.on("request", (request) => {
    // Server actions are POSTs with a Next-Action header; dev tooling posts without one.
    if (request.method() === "POST" && request.headers()["next-action"]) posted = true;
  });

  await page.getByRole("button", { name: loginTexts.submit }).click();
  const email = field(page, loginTexts.email);
  await expect(email).toHaveAttribute("aria-invalid", "true");
  await expect(email).toBeFocused();
  await expect(page.getByText(es.validation.emailRequired)).toBeVisible();
  await expect(page.getByText(es.validation.passwordRequired)).toBeVisible();

  await email.fill("ana");
  await email.blur();
  await expect(page.getByText(es.validation.emailInvalid)).toBeVisible();
  expect(posted).toBe(false);
});

test("the sign-in rate limit lets the first attempts through", async ({ page }) => {
  const email = `limite-${test.info().project.name}@woodoo.test`;
  await clearAuthLimits(email);
  await page.goto("/login");
  // As many as the limit allows (a sliding window: wherever a boundary falls).
  for (let i = 0; i < 5; i += 1) {
    await attempt(page, email, demoPassword);
    await expect(formAlert(page)).toHaveText(es.auth.errors.invalidCredentials);
  }
  await clearAuthLimits(email);
});

test("the sign-in rate limit refuses with a localized message", async ({ page }) => {
  const email = `limite-lleno-${test.info().project.name}@woodoo.test`;
  // The limit already used up, independent of the clock.
  await clearAuthLimits(email);
  await exhaustSignInLimit(email);
  await page.goto("/login");
  await attempt(page, email, demoPassword);
  await expect(formAlert(page)).toHaveText(es.auth.errors.rateLimited);
  await expect(page).toHaveURL(/\/login/);
  await clearAuthLimits(email);
});

test("a protected page sends guests to sign-in and back afterwards", async ({ page }) => {
  const user = demoUser("sales");
  await page.goto("/?desde=e2e");
  await expect(page).toHaveURL(/\/login\?next=%2F%3Fdesde%3De2e$/);

  await clearAuthLimits(user.email);
  await submitLogin(page, user.email, demoPassword);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(greeting(user.displayName));
  expect(new URL(page.url()).pathname + new URL(page.url()).search).toBe("/?desde=e2e");
});

// Dot segments that normalise into "//evil.test" (a protocol-relative URL).
const dotSegmentNexts = [
  "/.//evil.test/phish",
  "/%2e//evil.test",
  "/x/..//evil.test",
  "/..//evil.test",
];

for (const next of [
  "https://evil.test",
  "//evil.test/x",
  "/\\evil.test",
  "javascript:alert(1)",
  ...dotSegmentNexts,
]) {
  test(`an open redirect attempt (next=${next}) stays on-site`, async ({ page, baseURL }) => {
    const user = demoUser("readonly");
    await clearAuthLimits(user.email);
    await page.goto(`/login?next=${encodeURIComponent(next)}`);
    await submitLogin(page, user.email, demoPassword);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(greeting(user.displayName));
    expect(page.url()).toBe(`${baseURL}/`);
  });
}

test("a signed-in visit to /login with a crafted next stays on-site", async ({ page, baseURL }) => {
  const user = demoUser("readonly");
  await signIn(page, user);
  const offSite: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).origin !== baseURL) offSite.push(request.url());
  });
  for (const next of dotSegmentNexts) {
    await page.goto(`/login?next=${encodeURIComponent(next)}`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(greeting(user.displayName));
    expect(page.url(), next).toBe(`${baseURL}/`);
  }
  expect(offSite).toEqual([]);
});

test("session cookies are httpOnly and SameSite=Lax", async ({ page }) => {
  await signIn(page, demoUser("warehouse"));
  const cookies = await page.context().cookies();
  const session = cookies.filter((cookie) => cookie.name.startsWith("sb-"));
  expect(session.length).toBeGreaterThan(0);
  for (const cookie of session) {
    expect(cookie, cookie.name).toMatchObject({ httpOnly: true, sameSite: "Lax", path: "/" });
  }
  // JavaScript in the page sees none of them.
  expect(await page.evaluate(() => document.cookie)).not.toContain("sb-");
});

test("sign-out ends the session, and replayed old cookies are refused", async ({
  page,
  browser,
  baseURL,
}) => {
  await signIn(page, demoUser("manager"));
  const oldCookies = await page.context().cookies();

  await signOut(page);
  // The notice toast, in Base UI's polite live region.
  await expect(page.getByRole("region").getByText(es.auth.notices.signedOut)).toBeVisible();
  await page.goto("/");
  await expect(page).toHaveURL(/\/login$/);

  // An attacker who copied the cookies before sign-out gets nothing: the access token has not
  // expired yet, but its session is gone.
  const replay = await browser.newContext({ baseURL });
  try {
    await replay.addCookies(oldCookies);
    const response = await replay.request.get("/", { maxRedirects: 0 });
    expect(response.status()).toBe(307);
    expect(response.headers().location).toMatch(/^\/login/);

    const replayPage = await replay.newPage();
    await replayPage.goto("/");
    await expect(replayPage).toHaveURL(/\/login$/);
  } finally {
    await replay.close();
  }
});

test("the sign-in form works with the keyboard alone, with a visible focus", async ({ page }) => {
  const user = demoUser("admin");
  await clearAuthLimits(user.email);
  await page.goto("/login");

  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: es.common.skipToContent })).toBeFocused();

  const email = field(page, loginTexts.email);
  for (
    let i = 0;
    i < 15 && !(await email.evaluate((el) => el === document.activeElement));
    i += 1
  ) {
    await page.keyboard.press("Tab");
  }
  await expect(email).toBeFocused();
  const outline = await email.evaluate((el) => {
    const style = getComputedStyle(el);
    return { style: style.outlineStyle, width: style.outlineWidth };
  });
  expect(outline).toEqual({ style: "solid", width: "2px" });

  await page.keyboard.type(user.email);
  await page.keyboard.press("Tab");
  await expect(field(page, loginTexts.password)).toBeFocused();
  await page.keyboard.type(demoPassword);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(greeting(user.displayName));
});

for (const path of ["/login", "/forgot-password", forgedResetPath()]) {
  test(`${path} has no horizontal scroll and one h1`, async ({ page }) => {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
    const fits = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    );
    expect(fits).toBe(true);
  });
}

test("the theme switch applies dark mode and keeps it; system follows the OS", async ({ page }) => {
  await page.goto("/login");
  const html = page.locator("html");
  await expect(html).toHaveAttribute("data-theme", "system");
  const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const light = await background();

  await page.getByRole("button", { name: es.common.theme.dark }).click();
  await expect(html).toHaveAttribute("data-theme", "dark");
  await expect(page.getByRole("button", { name: es.common.theme.dark })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect.poll(background).not.toBe(light);
  const dark = await background();

  await page.reload();
  await expect(html).toHaveAttribute("data-theme", "dark");
  const themeCookie = (await page.context().cookies()).find((c) => c.name === "woodoo_theme");
  expect(themeCookie).toMatchObject({ value: "dark", httpOnly: true, sameSite: "Lax" });

  await page.getByRole("button", { name: es.common.theme.system }).click();
  await expect(html).toHaveAttribute("data-theme", "system");
  await page.emulateMedia({ colorScheme: "dark" });
  await expect.poll(background).toBe(dark);
  await page.emulateMedia({ colorScheme: "light" });
  await expect.poll(background).toBe(light);
});

test("guests switch the language; a signed-in user gets their profile language", async ({
  page,
}) => {
  const user = demoUser("admin");
  await clearAuthLimits(user.email);
  await page.goto("/login");

  await page.getByRole("button", { name: "English" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(en.auth.login.title);
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  const localeCookie = (await page.context().cookies()).find((c) => c.name === "woodoo_locale");
  expect(localeCookie).toMatchObject({ value: "en", httpOnly: true });

  await field(page, en.auth.login.email).fill(user.email);
  await field(page, en.auth.login.password).fill(demoPassword);
  await page.getByRole("button", { name: en.auth.login.submit }).click();
  // The profile says Spanish, and the profile wins over the guest cookie (DIRECTRICES 4.3).
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(greeting(user.displayName));
  await expect(page.locator("html")).toHaveAttribute("lang", "es");
});

test("forgot password answers the same for any address and checks the input", async ({ page }) => {
  const unknown = `nadie-olvido-${test.info().project.name}@woodoo.test`;
  await clearAuthLimits(unknown);
  await page.goto("/forgot-password");

  await field(page, loginTexts.email).fill("no-es-un-correo");
  await page.getByRole("button", { name: es.auth.forgot.submit }).click();
  await expect(page.getByText(es.validation.emailInvalid)).toBeVisible();

  await field(page, loginTexts.email).fill(unknown);
  await page.getByRole("button", { name: es.auth.forgot.submit }).click();
  await expect(formAlert(page)).toHaveText(es.auth.forgot.sent);
  await expect(formAlert(page)).toHaveAttribute("role", "status");
});

test("a reset link without a token explains what to do", async ({ page }) => {
  await page.goto("/reset-password");
  await expect(
    page.getByRole("alert").filter({ hasText: es.auth.reset.linkInvalid }),
  ).toBeVisible();
  await page.getByRole("link", { name: es.auth.reset.requestNew }).click();
  await expect(page).toHaveURL(/\/forgot-password$/);
});
