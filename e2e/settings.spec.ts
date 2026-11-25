// Company settings end to end (stage 2.6a, DIRECTRICES 4.3, 9.1, 9.2, 14.5; docs/design.md 11.8),
// desktop and 360 px: the Settings navigation from the slot, company data with a wrong NIF and
// its localized error, the logo upload (and an SVG refused, the image route closed to guests),
// the default language seen by a fresh guest while the admin keeps theirs, tax rates and invoice
// series with wrong input, saves and undo. The settings row is shared: the projects take turns
// (a lock) and the row is put back afterwards.
import { expect, test, type Page } from "@playwright/test";

import en from "../messages/en.json";
import es from "../messages/es.json";
import crmEs from "../modules/crm/i18n/es.json";
import { pngBytes, svgBytes } from "../tests/fixtures/images";

import { closeHelpers, demoUser, field, signIn } from "./helpers/auth";
import {
  lockSettings,
  readSettingsRow,
  removeLogosSince,
  restoreSettings,
  unlockSettings,
  type SettingsRow,
} from "./helpers/settings";
import { runTag } from "./helpers/users";

const s = es.settings;
const v = es.views;
const f = es.models.core_settings.fields;

const isMobile = (page: Page) => (page.viewportSize()?.width ?? 1280) < 768;

const fill = (text: string, values: Record<string, string | number>) =>
  Object.entries(values).reduce(
    (out, [name, value]) => out.replace(`{${name}}`, String(value)),
    text,
  );

async function noHorizontalScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

const toast = (page: Page, text: string) => page.getByRole("dialog").filter({ hasText: text });

/** Undo from the toast: the preview dialog, then its confirm button. */
async function undoFromToast(page: Page, text: string): Promise<void> {
  await toast(page, text).getByRole("button", { name: v.form.undo }).click();
  const dialog = page.getByRole("dialog", { name: v.undo.title });
  await expect(dialog.getByText(v.undo.overwriteWarning)).toBeVisible();
  await dialog.getByRole("button", { name: /Deshacer en 1 registro/ }).click();
  await expect(dialog).toBeHidden();
}

test.describe.configure({ mode: "serial" });

let original: SettingsRow;
let tag: string;
const startedAt = new Date();

test.beforeAll(async () => {
  // The other project may hold the row for a few minutes.
  test.setTimeout(600_000);
  await lockSettings();
  original = await readSettingsRow();
  tag = runTag();
});

test.afterAll(async () => {
  try {
    await restoreSettings(original);
    await removeLogosSince(startedAt, original.logo_path);
  } finally {
    await unlockSettings();
    await closeHelpers();
  }
});

test.beforeEach(async ({ page }) => {
  await signIn(page, demoUser("admin"));
});

test("builds the Settings navigation from the slot, on desktop and on a phone", async ({
  page,
}) => {
  await page.goto("/settings");
  await expect(page.getByRole("heading", { level: 1, name: s.title })).toBeVisible();
  const list = page.getByRole("main").getByRole("link");
  for (const key of [
    "profile",
    "company",
    "languages",
    "taxes",
    "invoiceSeries",
    "users",
    "customFields",
    "modules",
  ] as const) {
    await expect(list.filter({ hasText: s.sections[key].title }).first()).toBeVisible();
  }
  await noHorizontalScroll(page);

  if (isMobile(page)) {
    await expect(page.getByRole("navigation", { name: s.nav.label })).toBeHidden();
    await list.filter({ hasText: s.sections.company.title }).click();
    await expect(
      page.getByRole("heading", { level: 1, name: s.sections.company.title }),
    ).toBeVisible();
    await page.getByRole("link", { name: s.nav.back }).click();
    await expect(page).toHaveURL(/\/settings$/);
  } else {
    const nav = page.getByRole("navigation", { name: s.nav.label });
    await nav.getByRole("link", { name: s.sections.taxes.title }).click();
    await expect(
      page.getByRole("heading", { level: 1, name: s.sections.taxes.title }),
    ).toBeVisible();
    await expect(nav.getByRole("link", { name: s.sections.taxes.title })).toHaveAttribute(
      "aria-current",
      "page",
    );
    // The back link of the content (the shell's menu and breadcrumbs have a Settings link too).
    await expect(page.getByRole("main").getByRole("link", { name: s.nav.back })).toBeHidden();
  }

  // The module manager lists the installed modules (crm since stage 3), each with its switch.
  await page.goto("/settings/modules");
  await expect(
    page.getByRole("switch", { name: s.modules.switch.replace("{name}", crmEs.module.name) }),
  ).toBeVisible();
});

test("edits company data: a wrong NIF is refused with a localized message, then saved and undone", async ({
  page,
}) => {
  await page.goto("/settings/company");
  await expect(
    page.getByRole("heading", { level: 1, name: s.sections.company.title }),
  ).toBeVisible();
  await expect(field(page, f.company_name)).toHaveValue(String(original.company_name));

  await field(page, f.tax_id).fill("B46000007");
  await field(page, f.city).fill(`Valencia ${tag}`);
  await page.getByRole("button", { name: v.form.save }).click();
  // Under the field (the long form's error summary at the top repeats it as a link, 2.7b).
  await expect(
    page.locator("[data-slot=field-error]").getByText(es.validation.invalidTaxId),
  ).toBeVisible();
  await expect(field(page, f.tax_id)).toHaveAttribute("aria-invalid", "true");
  expect((await readSettingsRow()).city).toBe(original.city);
  await noHorizontalScroll(page);

  await field(page, f.tax_id).fill("b-46.000.006");
  await page.getByRole("button", { name: v.form.save }).click();
  await expect(toast(page, v.form.saved)).toBeVisible();
  await expect.poll(async () => (await readSettingsRow()).city).toBe(`Valencia ${tag}`);
  expect((await readSettingsRow()).tax_id).toBe("B46000006");

  await undoFromToast(page, v.form.saved);
  await expect.poll(async () => (await readSettingsRow()).city).toBe(original.city);
});

test("uploads a logo, refuses an SVG, and serves the logo to signed-in people only", async ({
  page,
  playwright,
  baseURL,
}) => {
  await page.goto("/settings/company");
  const logo = s.company.logo;
  const input = page.getByLabel(logo.file);

  await input.setInputFiles({ name: "logo.svg", mimeType: "image/svg+xml", buffer: svgBytes });
  await page.getByRole("button", { name: logo.upload }).click();
  await expect(page.getByTestId("form-alert")).toHaveText(logo.refused.not_an_image);

  await input.setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: pngBytes });
  await page.getByRole("button", { name: logo.upload }).click();
  await expect(toast(page, logo.saved)).toBeVisible();
  const image = page.getByRole("img", { name: logo.alt });
  await expect(image).toBeVisible();
  const path = (await readSettingsRow()).logo_path as string;
  expect(path).toMatch(/^logos\/[0-9a-f-]{36}\.png$/);

  const src = (await image.getAttribute("src")) as string;
  const served = await page.request.get(src);
  expect(served.status()).toBe(200);
  expect(served.headers()["content-type"]).toBe("image/png");
  expect(served.headers()["x-content-type-options"]).toBe("nosniff");
  expect(Buffer.from(await served.body()).equals(pngBytes)).toBe(true);

  const guest = await playwright.request.newContext({ baseURL });
  try {
    const refused = await guest.get(src);
    expect(refused.status()).toBe(401);
    expect(await refused.text()).not.toContain("logos/");
  } finally {
    await guest.dispose();
  }
  await noHorizontalScroll(page);
});

test("changes the default language: a fresh guest sees it, the admin keeps their own", async ({
  page,
  browser,
  baseURL,
}) => {
  await page.goto("/settings/languages");
  await expect(page.getByText("English", { exact: true }).first()).toBeVisible();
  const choose = async (language: string) => {
    await page.getByRole("combobox", { name: new RegExp(`^${f.default_language}`) }).click();
    await page.getByRole("option", { name: language }).click();
    await page.getByRole("button", { name: v.form.save }).click();
    await expect(toast(page, v.form.saved).last()).toBeVisible();
  };
  const freshGuestHeading = async () => {
    // A first visit: no cookie at all, so the Settings default decides.
    const guest = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    try {
      const visit = await guest.newPage();
      await visit.goto("/login");
      return {
        heading: await visit.getByRole("heading", { level: 1 }).textContent(),
        lang: await visit.locator("html").getAttribute("lang"),
      };
    } finally {
      await guest.close();
    }
  };

  try {
    await choose("English");
    await expect.poll(async () => (await readSettingsRow()).default_language).toBe("en");
    expect(await freshGuestHeading()).toEqual({ heading: en.auth.login.title, lang: "en" });
    // The admin's own language (profile) wins over the default.
    await page.reload();
    await expect(
      page.getByRole("heading", { level: 1, name: s.sections.languages.title }),
    ).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("lang", "es");
  } finally {
    await choose("español");
  }
  await expect.poll(async () => (await readSettingsRow()).default_language).toBe("es");
  expect(await freshGuestHeading()).toEqual({ heading: es.auth.login.title, lang: "es" });
});

test("edits tax rates with wrong input first, then saves and undoes them", async ({ page }) => {
  const t = s.taxes;
  await page.goto("/settings/taxes");
  const count = (original.tax_rates as unknown[]).length;
  await page.getByRole("button", { name: t.add }).click();
  const added = page.getByRole("group", { name: fill(t.rateName, { number: count + 1 }) });
  await added.getByLabel(fill(t.label, { language: "español" })).fill(`Especial ${tag}`);
  await added.getByLabel(t.percent).fill("abc");
  await page.getByRole("button", { name: v.form.save }).click();
  await expect(added.getByText(t.rateUnreadable)).toBeVisible();
  await expect(added.getByLabel(t.percent)).toBeFocused();

  await added.getByLabel(t.percent).fill("5,5");
  await page.getByRole("button", { name: v.form.save }).click();
  await expect(toast(page, t.saved)).toBeVisible();
  await expect
    .poll(async () =>
      ((await readSettingsRow()).tax_rates as { rate_bp: number }[]).map((r) => r.rate_bp),
    )
    .toContain(550);
  await noHorizontalScroll(page);

  await undoFromToast(page, t.saved);
  await expect
    .poll(async () => ((await readSettingsRow()).tax_rates as unknown[]).length)
    .toBe(count);
});

test("edits invoice series: a wrong code is refused, a new series shows its first number", async ({
  page,
}) => {
  const t = s.invoiceSeries;
  await page.goto("/settings/invoice-series");
  const count = (original.invoice_series as unknown[]).length;
  await page.getByRole("button", { name: t.add }).click();
  const added = page.getByRole("main").getByRole("group").nth(count);
  await added.getByLabel(t.code).fill("f!");
  await added.getByLabel(t.prefix).fill("FS{YYYY}-");
  await page.getByRole("button", { name: v.form.save }).click();
  await expect(added.getByText(s.errors.codeInvalid)).toBeVisible();

  await added.getByLabel(t.code).fill("FS");
  const year = new Date().getFullYear();
  await expect(added.getByText(`FS${year}-0001`)).toBeVisible();
  await page.getByRole("button", { name: v.form.save }).click();
  await expect(toast(page, t.saved)).toBeVisible();
  await expect
    .poll(async () =>
      ((await readSettingsRow()).invoice_series as { code: string }[]).map((x) => x.code),
    )
    .toContain("FS");
  await noHorizontalScroll(page);
});
