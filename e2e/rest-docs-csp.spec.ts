// The REST API documentation page (DIRECTRICES 10.6, 14.7): server-rendered from the OpenAPI
// document, it raises no CSP violation and no console error against a production build (the
// `prod` project) — for a guest (the public shape) and for a signed-in person (their own view).
import { expect, test, type Page } from "@playwright/test";

import es from "../messages/es.json";
import crmEs from "../modules/crm/i18n/es.json";

import { closeHelpers, demoUser, signIn } from "./helpers/auth";

const d = es.restDocs;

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

test("the API docs render under the CSP, public and signed in", async ({ page }) => {
  test.setTimeout(90_000);
  const problems = await watch(page);

  const guest = await page.goto("/api/docs");
  expect(guest?.status()).toBe(200);
  await expect(page.getByRole("heading", { level: 1, name: d.title })).toBeVisible();
  await expect(page.getByText(d.public)).toBeVisible();
  await expect(
    page.getByRole("heading", { level: 3, name: new RegExp(crmEs.contact.plural) }),
  ).toBeVisible();

  await signIn(page, demoUser("admin"));
  await page.goto("/api/docs");
  await expect(page.getByText(d.own)).toBeVisible();
  await expect(page.getByRole("link", { name: d.keys })).toBeVisible();

  // The document itself is JSON from the same origin.
  const json = await page.request.get("/api/v1/openapi.json");
  expect(json.status()).toBe(200);
  expect(((await json.json()) as { openapi: string }).openapi).toBe("3.1.0");

  expect(problems).toEqual([]);
});
