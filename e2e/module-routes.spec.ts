// The modules' pages through the app's generic routes (core/modules/routes.ts, proxy.ts): real
// HTTP statuses before anything streams — 200 for a page an enabled module serves (list, new
// record, record, its Settings page), 404 for an unknown address and a malformed record URL, and
// a 307 to sign in for a guest. The disabled module's 404s are in crm-modules.spec.ts (serial).
import { expect, test } from "@playwright/test";

import es from "../messages/es.json";

import { closeHelpers, demoUser, signIn } from "./helpers/auth";
import { seeded } from "./helpers/crm";

const modulePages = [
  "/crm/contacts",
  "/crm/contacts/new",
  `/crm/contacts/${seeded.company}`,
  "/crm/deals",
  `/crm/deals/${seeded.deal}`,
  "/crm/activities/new",
  "/settings/crm-stages",
  "/settings/crm-stages/new",
];

test.afterAll(closeHelpers);

test("module pages answer 200, unknown and malformed ones a real 404", async ({ page }) => {
  test.setTimeout(120_000);
  await signIn(page, demoUser("admin"));
  for (const path of modulePages) {
    const answer = await page.request.get(path, { maxRedirects: 0 });
    expect(answer.status(), path).toBe(200);
  }
  for (const path of [
    "/crm",
    "/crm/contacts/nope",
    "/crm/contacts/new/x",
    `/crm/contacts/${seeded.company}/edit`,
    "/settings/crm-stages/nope",
    "/settings/nothing",
    "/this-page-does-not-exist",
  ]) {
    const answer = await page.request.get(path, { maxRedirects: 0 });
    expect(answer.status(), path).toBe(404);
  }
  // In the browser: the not-found page, and a module page rendered in full.
  const response = await page.goto("/crm/contacts/nope");
  expect(response?.status()).toBe(404);
  await expect(page.getByRole("heading", { name: es.notFound.title })).toBeVisible();
  await page.goto("/settings/crm-stages");
  await expect(page.getByRole("heading", { level: 1, name: "Etapas del embudo" })).toBeVisible();
  // Inside the Settings layout: its side navigation from 768 px, its back link below.
  if ((page.viewportSize()?.width ?? 1280) >= 768) {
    await expect(page.getByRole("navigation", { name: es.settings.nav.label })).toBeVisible();
  } else {
    await expect(
      page.getByRole("main").getByRole("link", { name: es.settings.nav.back }),
    ).toBeVisible();
  }
});

test("a guest asking for a module page is sent to sign in", async ({ playwright, baseURL }) => {
  const guest = await playwright.request.newContext({ baseURL });
  try {
    for (const path of [...modulePages, "/crm/contacts/nope"]) {
      const answer = await guest.get(path, { maxRedirects: 0 });
      expect(answer.status(), path).toBe(307);
      expect(answer.headers().location, path).toBe(`/login?next=${encodeURIComponent(path)}`);
    }
  } finally {
    await guest.dispose();
  }
});
