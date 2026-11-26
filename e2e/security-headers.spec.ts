import { expect, test, type APIResponse, type Page } from "@playwright/test";

import es from "../messages/es.json";

import { closeHelpers, demoUser, field, forgedResetPath, signIn, signOut } from "./helpers/auth";

// DIRECTRICES 14.7: security headers on every response, CSP with a per-request nonce.
// The `prod` Playwright project runs this file against a production build as well, where the
// CSP has no inline-style allowance and HSTS is sent (also unit-tested in
// tests/security/headers.test.ts).

const pages = [
  // Guests are redirected to sign-in; the checks apply to the page they end on.
  { path: "/", status: 200, heading: es.auth.login.title },
  { path: "/login", status: 200, heading: es.auth.login.title },
  { path: "/forgot-password", status: 200, heading: es.auth.forgot.title },
  {
    path: forgedResetPath(),
    status: 200,
    heading: es.auth.reset.title,
  },
  // Deny by default: an unknown address sends a guest to sign in (the signed-in 404 is below).
  { path: "/this-page-does-not-exist", status: 200, heading: es.auth.login.title },
];

function nonceOf(csp: string): string {
  const nonce = /'nonce-([^']+)'/.exec(csp)?.[1];
  expect(nonce, `no nonce in CSP: ${csp}`).toBeTruthy();
  return nonce as string;
}

function cspOf(response: APIResponse): string {
  const csp = response.headers()["content-security-policy"];
  expect(csp, "Content-Security-Policy header").toBeTruthy();
  return csp as string;
}

// Collects CSP violations and console errors from the moment the page starts loading.
async function watchViolations(page: Page): Promise<string[]> {
  const problems: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") problems.push(message.text());
  });
  page.on("pageerror", (error) => problems.push(error.message));
  await page.exposeFunction("__reportCspViolation", (text: string) => problems.push(text));
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (event) => {
      const report = (window as unknown as { __reportCspViolation: (text: string) => void })
        .__reportCspViolation;
      report(`CSP violation: ${event.violatedDirective} ${event.blockedURI}`);
    });
  });
  return problems;
}

for (const { path, status, heading } of pages) {
  test(`${path} carries the security headers`, async ({ request }) => {
    const response = await request.get(path);
    expect(response.status()).toBe(status);

    const headers = response.headers();
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
    expect(headers["x-frame-options"]).toBe("DENY");
    expect(headers["permissions-policy"]).toBe("camera=(), microphone=(), geolocation=()");
    expect(headers["x-powered-by"]).toBeUndefined();

    const csp = cspOf(response);
    const nonce = nonceOf(csp);
    expect(csp).toContain(`script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`);
    for (const directive of [
      "object-src 'none'",
      "base-uri 'self'",
      "frame-ancestors 'none'",
      "form-action 'self'",
    ]) {
      expect(csp).toContain(directive);
    }
  });

  test(`${path} puts the request's nonce on every script`, async ({ request }) => {
    const response = await request.get(path);
    const nonce = nonceOf(cspOf(response));
    const scripts = (await response.text()).match(/<script\b[^>]*>/g) ?? [];

    expect(scripts.length).toBeGreaterThan(0);
    for (const tag of scripts) expect(tag).toContain(`nonce="${nonce}"`);
  });

  test(`${path} renders with no CSP violations`, async ({ page }) => {
    const problems = await watchViolations(page);

    const response = await page.goto(path);

    expect(response?.status()).toBe(status);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(heading);
    // window.next appears once the framework's scripts have run, i.e. they were not blocked.
    await page.waitForFunction(() => "next" in window);
    await page.waitForLoadState("load");
    // The browser logs the 404 status of the document itself; that is expected, not a problem.
    const expected = "the server responded with a status of 404";
    expect(problems.filter((text) => status !== 404 || !text.includes(expected))).toEqual([]);
  });
}

test("a production build allows only nonce'd styles and sends HSTS", async ({ request }) => {
  test.skip(test.info().project.name !== "prod", "production build only (prod project)");

  const response = await request.get("/");
  const csp = cspOf(response);
  const nonce = nonceOf(csp);

  expect(csp).toContain(`style-src 'self' 'nonce-${nonce}'`);
  expect(csp).not.toContain("'unsafe-eval'");
  expect(csp).not.toMatch(/style-src [^;]*'unsafe-inline'/);
  expect(response.headers()["strict-transport-security"]).toBe(
    "max-age=63072000; includeSubDomains",
  );
});

test("the CSP nonce differs between two requests", async ({ request }) => {
  const first = nonceOf(cspOf(await request.get("/")));
  const second = nonceOf(cspOf(await request.get("/")));

  expect(first).not.toBe(second);
});

test("build assets carry nosniff", async ({ request }) => {
  const response = await request.get("/favicon.ico");

  expect(response.status()).toBe(200);
  expect(response.headers()["x-content-type-options"]).toBe("nosniff");
});

test("signed-in page, server actions and toasts run with no CSP violations", async ({ page }) => {
  const problems = await watchViolations(page);

  await signIn(page, demoUser("admin"));
  await page.waitForLoadState("load");
  await signOut(page);
  await expect(page.getByRole("region").getByText(es.auth.notices.signedOut)).toBeVisible();
  await page.getByRole("button", { name: es.common.theme.dark }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await field(page, es.auth.login.email).fill("x");
  await page.getByRole("button", { name: es.auth.login.submit }).click();
  await expect(page.getByText(es.validation.emailInvalid)).toBeVisible();

  expect(problems).toEqual([]);
});

test("the signed-in 404 page carries the headers, a nonce on every script, and no violation", async ({
  page,
}) => {
  const problems = await watchViolations(page);
  await signIn(page, demoUser("admin"));

  const response = await page.request.get("/this-page-does-not-exist");
  expect(response.status()).toBe(404);
  expect(response.headers()["x-content-type-options"]).toBe("nosniff");
  expect(response.headers()["x-frame-options"]).toBe("DENY");
  const nonce = nonceOf(cspOf(response));
  const scripts = (await response.text()).match(/<script\b[^>]*>/g) ?? [];
  expect(scripts.length).toBeGreaterThan(0);
  for (const tag of scripts) expect(tag).toContain(`nonce="${nonce}"`);

  const page404 = await page.goto("/this-page-does-not-exist");
  expect(page404?.status()).toBe(404);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(es.notFound.title);
  await page.waitForFunction(() => "next" in window);
  await page.waitForLoadState("load");
  const expected = "the server responded with a status of 404";
  expect(problems.filter((text) => !text.includes(expected))).toEqual([]);
});

test("routes that serve uploaded files keep their own sandboxed policy", async ({ page }) => {
  await signIn(page, demoUser("admin"));
  // A record image (none uploaded: the JSON answer), the company logo, and a guest's 401: the
  // proxy gives these routes their own policy, never the page policy with its nonce.
  const answers = [
    await page.request.get(
      "/api/images/inventory.product/7b3f0000-0000-4000-8000-000000000001/image_path",
    ),
    await page.request.get("/api/settings/logo"),
    await page.context().request.get("/api/images/inventory.product/x/image_path", {
      headers: { cookie: "" },
    }),
  ];
  for (const answer of answers) {
    expect(answer.headers()["content-security-policy"], answer.url()).toBe(
      "default-src 'none'; sandbox",
    );
    expect(answer.headers()["x-content-type-options"]).toBe("nosniff");
  }
});

test("a production build sends session cookies with Secure", async ({ page }) => {
  test.skip(test.info().project.name !== "prod", "production build only (prod project)");

  await signIn(page, demoUser("readonly"));
  const session = (await page.context().cookies()).filter((c) => c.name.startsWith("sb-"));
  expect(session.length).toBeGreaterThan(0);
  for (const cookie of session) {
    expect(cookie, cookie.name).toMatchObject({ httpOnly: true, secure: true, sameSite: "Lax" });
  }
});

test.afterAll(closeHelpers);
