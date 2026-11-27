// My profile and the limits of Settings for other roles (stage 2.6a), desktop and 360 px: a sales
// user changes their own language — the interface switches at once — and undoes it; a wrong name
// is refused; the sales user cannot open company settings (permission-denied state, no data);
// guests get a real redirect and a malformed record id a real 404.
import { expect, test, type Page } from "@playwright/test";

import en from "../messages/en.json";
import es from "../messages/es.json";

import {
  closeHelpers,
  createTempUser,
  deleteTempUser,
  demoUser,
  field,
  freshPassword,
  signIn,
  type TempUser,
} from "./helpers/auth";

const s = es.settings;

const isMobile = (page: Page) => (page.viewportSize()?.width ?? 1280) < 768;

async function noHorizontalScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

test.afterAll(async () => {
  await closeHelpers();
});

test("a sales user changes their own language on My profile, sees it at once, and undoes it", async ({
  page,
}) => {
  // Their own throw-away user: the demo sales user keeps Spanish for the other tests.
  const password = freshPassword();
  const user: TempUser = await createTempUser("perfil", password, "sales");
  try {
    await signIn(page, user, "/login", password);
    await page.goto("/settings/profile");
    await expect(
      page.getByRole("heading", { level: 1, name: s.sections.profile.title }),
    ).toBeVisible();
    // Only their own sections (My profile, their access keys): nothing else of Settings.
    if (!isMobile(page)) {
      const nav = page.getByRole("navigation", { name: s.nav.label });
      await expect(nav.getByRole("link")).toHaveCount(2);
      await expect(
        nav.getByRole("link", { name: s.sections.accessKeys.title, exact: true }),
      ).toBeVisible();
    }

    // A name cannot be empty.
    await field(page, es.models.core_user.fields.display_name).fill("");
    await page.getByRole("button", { name: es.views.form.save }).click();
    await expect(page.getByText(es.validation.required).first()).toBeVisible();
    await field(page, es.models.core_user.fields.display_name).fill(user.displayName);

    await page
      .getByRole("combobox", { name: new RegExp(`^${es.models.core_user.fields.locale}`) })
      .click();
    await page.getByRole("option", { name: "English" }).click();
    await page.getByRole("button", { name: es.views.form.save }).click();
    // The interface switches to English at once.
    await expect(
      page.getByRole("heading", { level: 1, name: en.settings.sections.profile.title }),
    ).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await noHorizontalScroll(page);

    // The toast was shown before the switch, in Spanish; the undo dialog opens in English.
    const toast = page.getByRole("dialog").filter({ hasText: es.views.form.saved });
    await toast.getByRole("button", { name: es.views.form.undo }).click();
    const dialog = page.getByRole("dialog", { name: en.views.undo.title });
    await dialog.getByRole("button", { name: /Undo 1 record/ }).click();
    await expect(dialog).toBeHidden();
    await page.reload();
    await expect(
      page.getByRole("heading", { level: 1, name: s.sections.profile.title }),
    ).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("lang", "es");
  } finally {
    await deleteTempUser(user);
  }
});

test("a sales user cannot open any settings page but My profile: permission denied, no data", async ({
  page,
}) => {
  await signIn(page, demoUser("sales"));
  for (const path of [
    "/settings/company",
    "/settings/languages",
    "/settings/taxes",
    "/settings/invoice-series",
    "/settings/users",
    "/settings/custom-fields",
    "/settings/modules",
  ]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { name: es.views.denied.title }), path).toBeVisible();
    await expect(field(page, es.models.core_settings.fields.tax_id), path).toHaveCount(0);
    await expect(page.getByText("B46000006"), path).toHaveCount(0);
  }
  await page.goto("/settings");
  // The section list of the content (the Settings navigation, inside main too, is checked above).
  const links = page.getByRole("main").locator("a:not(nav a)");
  await expect(links.filter({ hasText: s.sections.profile.title })).toBeVisible();
  await expect(links.filter({ hasText: s.sections.company.title })).toHaveCount(0);
  // The logo route answers people who are signed in, whatever their role.
  expect([200, 404]).toContain((await page.request.get("/api/settings/logo")).status());
});

test("guests get a real redirect, a malformed record id a real 404", async ({
  page,
  playwright,
  baseURL,
}) => {
  const guest = await playwright.request.newContext({ baseURL });
  try {
    const settings = await guest.get("/settings/company", { maxRedirects: 0 });
    expect(settings.status()).toBe(307);
    expect(settings.headers().location).toBe("/login?next=%2Fsettings%2Fcompany");
    const record = await guest.get("/settings/users/not-a-uuid", { maxRedirects: 0 });
    expect(record.status()).toBe(307);
    // Deny by default: a page a module would add, and an unknown address, ask to sign in too.
    for (const [path, next] of [
      ["/crm/contacts", "%2Fcrm%2Fcontacts"],
      ["/this-page-does-not-exist?x=1", "%2Fthis-page-does-not-exist%3Fx%3D1"],
      ["/loginx", "%2Floginx"],
    ] as const) {
      const answer = await guest.get(path, { maxRedirects: 0 });
      expect(answer.status(), path).toBe(307);
      expect(answer.headers().location, path).toBe(`/login?next=${next}`);
    }
    // The sign-in pages stay open; /api routes answer for themselves (401, never a redirect).
    expect((await guest.get("/login", { maxRedirects: 0 })).status()).toBe(200);
    expect((await guest.get("/forgot-password", { maxRedirects: 0 })).status()).toBe(200);
    const logo = await guest.get("/api/settings/logo", { maxRedirects: 0 });
    expect(logo.status()).toBe(401);
  } finally {
    await guest.dispose();
  }
  await signIn(page, demoUser("admin"));
  const malformed = await page.request.get("/settings/users/not-a-uuid", { maxRedirects: 0 });
  expect(malformed.status()).toBe(404);
  const response = await page.goto("/settings/users/not-a-uuid");
  expect(response?.status()).toBe(404);
  await expect(page.getByRole("heading", { name: es.notFound.title })).toBeVisible();
  // Signed in, an unknown address is a real 404.
  const unknown = await page.request.get("/this-page-does-not-exist", { maxRedirects: 0 });
  expect(unknown.status()).toBe(404);
});
