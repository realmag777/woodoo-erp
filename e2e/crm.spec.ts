// Module crm, stage 3a (docs/briefs/03-module-crm.md criterion 3, the 3a part; DIRECTRICES 5.2,
// 8.2, 14.1, 14.2): as the salesperson, create a company (a wrong NIF first: the localized error),
// a person linked to it, open the company card with its Deals and Activities tabs, create a deal
// from the tab with the contact preset, find the contact and the deal in the command palette;
// a contact name with markup renders as text, the CSV export escapes a formula. The activity's
// due date and time picked with the keyboard in Spanish and in English, stored in UTC and found by
// the date-time filter. The CRM menu labels and a palette command in both languages, the guest's
// redirect, and a deal's URL for a role that may not read deals (IDOR). Desktop and 360 px; light
// and dark. Every record carries this run's tag and is removed afterwards.
import { readFile } from "node:fs/promises";

import { expect, test, type Page } from "@playwright/test";

import en from "../messages/en.json";
import es from "../messages/es.json";
import crmEn from "../modules/crm/i18n/en.json";
import crmEs from "../modules/crm/i18n/es.json";

import {
  clearAuthLimits,
  closeHelpers,
  createTempUser,
  deleteTempUser,
  demoUser,
  field,
  freshPassword,
  signIn,
  submitLogin,
  type TempUser,
} from "./helpers/auth";
import {
  activityDueAt,
  closeCrmDb,
  contactIdByName,
  removeCrmRows,
  seeded,
  setProfileLocale,
} from "./helpers/crm";
import { csvRows } from "./helpers/csv";
import { runTag } from "./helpers/users";

const v = es.views;
const c = crmEs.contact;
const tag = runTag();
const sales = demoUser("sales");

const isMobile = (page: Page) => (page.viewportSize()?.width ?? 1280) < 768;
const palette = (page: Page) => page.getByRole("dialog", { name: es.shell.palette.title });
const fill = (text: string, values: Record<string, string>) =>
  Object.entries(values).reduce((out, [name, value]) => out.replace(`{${name}}`, value), text);

async function noHorizontalScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

async function setTheme(page: Page, theme: "light" | "dark"): Promise<void> {
  await page
    .context()
    .addCookies([
      { name: "woodoo_theme", value: theme, domain: "127.0.0.1", path: "/", httpOnly: true },
    ]);
}

/** Picks an option of a select by its field label. */
async function choose(page: Page, label: string, option: string): Promise<void> {
  await page
    .getByRole("combobox", { name: new RegExp(`^${label}`) })
    .filter({ visible: true })
    .click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

async function save(page: Page): Promise<void> {
  await page.getByRole("button", { name: v.form.save }).filter({ visible: true }).click();
}

/** The new record's page after a create: its id from the address. */
async function createdId(page: Page, base: string): Promise<string> {
  await expect(page).toHaveURL(new RegExp(`${base}/[0-9a-f-]{36}`), { timeout: 15_000 });
  return new URL(page.url()).pathname.split("/").pop() as string;
}

async function newContact(
  page: Page,
  values: { kind: string; name: string; company?: string; taxId?: string },
): Promise<string> {
  await page.goto("/crm/contacts/new");
  await expect(
    page.getByRole("heading", { level: 1, name: fill(v.create.title, { model: c.singular }) }),
  ).toBeVisible();
  await choose(page, c.fields.kind, values.kind);
  await field(page, c.fields.name).fill(values.name);
  if (values.company) await choose(page, c.fields.company, values.company);
  if (values.taxId) await field(page, c.fields.tax_id).fill(values.taxId);
  await save(page);
  return createdId(page, "/crm/contacts");
}

/** A salesperson of this run whose profile is in English, signed in (the home greets in English). */
async function signInEnglish(page: Page, prefix: string): Promise<TempUser> {
  const password = freshPassword();
  const user = await createTempUser(`${tag}-${prefix}`, password, "sales");
  await setProfileLocale(user.id, "en");
  await clearAuthLimits(user.email);
  await page.context().clearCookies();
  await page.goto("/login");
  await submitLogin(page, user.email, password);
  await expect(
    page.getByRole("heading", {
      level: 1,
      name: en.auth.home.greeting.replace("{name}", user.displayName),
    }),
  ).toBeVisible({ timeout: 15_000 });
  return user;
}

test.afterAll(async () => {
  await removeCrmRows(tag);
  await closeCrmDb();
  await closeHelpers();
});

test.describe("as the salesperson", () => {
  test.describe.configure({ timeout: 180_000 });

  for (const [index, theme] of (["light", "dark"] as const).entries()) {
    test(`company, person, card tabs, deal, palette (${theme})`, async ({ page }) => {
      const run = `${tag}${index}`;
      const company = `${run} Talleres Albufera S.L.`;
      const person = `${run} Lucía Pons`;
      const dealTitle = `${run} Renovación de maquinaria`;
      await setTheme(page, theme);
      await signIn(page, sales);

      // The list, from the menu (the drawer below 1024 px).
      await page.goto("/crm/contacts");
      await expect(page.getByRole("heading", { level: 1, name: c.plural })).toBeVisible();
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await noHorizontalScroll(page);
      await page.getByRole("link", { name: v.list.new }).filter({ visible: true }).click();
      await expect(
        page.getByRole("heading", { level: 1, name: fill(v.create.title, { model: c.singular }) }),
      ).toBeVisible();
      await noHorizontalScroll(page);

      // A company with a wrong NIF: the localized error under the field, nothing saved.
      await choose(page, c.fields.kind, c.kinds.company);
      await field(page, c.fields.name).fill(company);
      await field(page, c.fields.tax_id).fill("B12345678");
      await save(page);
      await expect(page.getByText(es.validation.invalidTaxId).first()).toBeVisible();
      await expect(field(page, c.fields.tax_id)).toHaveAttribute("aria-invalid", "true");
      expect(await contactIdByName(company)).toBeUndefined();

      // Corrected: saved, on its own page, with "Undo" offered.
      await field(page, c.fields.tax_id).fill("b-46.876.546");
      await save(page);
      const companyId = await createdId(page, "/crm/contacts");
      await expect(page.getByRole("heading", { level: 1, name: company })).toBeVisible();
      await expect(page.getByRole("dialog").filter({ hasText: v.form.created })).toBeVisible();
      await expect(field(page, c.fields.tax_id)).toHaveValue("B46876546");

      // A person of that company.
      const personId = await newContact(page, {
        kind: c.kinds.person,
        name: person,
        company,
      });
      await expect(page.getByRole("heading", { level: 1, name: person })).toBeVisible();
      await expect(
        page.getByRole("combobox", { name: new RegExp(`^${c.fields.company}`) }),
      ).toHaveValue(company);
      expect(personId).not.toBe(companyId);

      // The company card: Deals and Activities tabs, empty so far.
      await page.goto(`/crm/contacts/${companyId}`);
      const tabs = page.getByRole("navigation", { name: v.record.tabs });
      await tabs.getByRole("link", { name: crmEs.tabs.activities }).click();
      await expect(page).toHaveURL(/tab=activities/);
      await expect(
        page.getByRole("heading", { level: 2, name: crmEs.tabs.activities }),
      ).toBeVisible();
      await expect(page.getByText(v.related.emptyTitle)).toBeVisible();
      await tabs.getByRole("link", { name: crmEs.tabs.deals }).click();
      await expect(page.getByRole("heading", { level: 2, name: crmEs.tabs.deals })).toBeVisible();
      await expect(page.getByText(v.related.emptyTitle)).toBeVisible();
      await noHorizontalScroll(page);

      // A deal from the tab: the contact comes preset.
      await page
        .getByRole("region", { name: crmEs.tabs.deals })
        .getByRole("link", { name: v.list.new })
        .click();
      await expect(page).toHaveURL(new RegExp(`/crm/deals/new\\?contact=${companyId}`));
      await expect(
        page.getByRole("combobox", { name: new RegExp(`^${crmEs.deal.fields.contact}`) }),
      ).toHaveValue(company);
      await field(page, crmEs.deal.fields.title).fill(dealTitle);
      await choose(page, crmEs.deal.fields.stage, "Propuesta");
      await field(page, crmEs.deal.fields.expected_value).fill("1234,50");
      await save(page);
      await createdId(page, "/crm/deals");
      await expect(page.getByRole("heading", { level: 1, name: dealTitle })).toBeVisible();
      await expect(field(page, crmEs.deal.fields.expected_value)).toHaveValue(/1234,50|1\.234,50/);

      // Back on the card, the deal is listed with its stage and value.
      await page.goto(`/crm/contacts/${companyId}?tab=deals`);
      const deals = page.getByRole("region", { name: crmEs.tabs.deals });
      await expect(deals.getByRole("link", { name: dealTitle })).toBeVisible();
      await expect(deals).toContainText("Propuesta");
      await expect(deals).toContainText(/1234,50|1\.234,50/);

      // The palette finds the contact and the deal.
      await page.keyboard.press("Control+k");
      const input = page.getByRole("combobox", { name: es.shell.palette.input });
      await expect(input).toBeFocused();
      await page.keyboard.type(`${run} Talleres`);
      await expect(palette(page).getByRole("option", { name: new RegExp(company) })).toBeVisible();
      await input.fill(`${run} Renovación`);
      const found = palette(page).getByRole("option", { name: new RegExp(dealTitle) });
      await expect(found).toBeVisible();
      await found.click();
      await expect(page.getByRole("heading", { level: 1, name: dealTitle })).toBeVisible();
    });
  }

  test("markup in a name is text, a formula in the CSV is escaped", async ({ page }) => {
    const markup = `<b>x</b> ${tag}`;
    const formula = `=SUM(1) ${tag}`;
    await signIn(page, sales);
    await newContact(page, { kind: c.kinds.company, name: markup });
    const heading = page.getByRole("heading", { level: 1 });
    await expect(heading).toHaveText(markup);
    await expect(heading.locator("b")).toHaveCount(0);
    await newContact(page, { kind: c.kinds.person, name: formula });

    await page.goto(`/crm/contacts?q=${encodeURIComponent(tag)}`);
    await expect(page.getByText(markup).filter({ visible: true }).first()).toBeVisible();
    const download = page.waitForEvent("download");
    await page.getByRole("link", { name: v.list.export }).filter({ visible: true }).click();
    const { rows } = csvRows(await readFile(await (await download).path(), "utf8"));
    const names = rows.map((row) => row[c.fields.name]);
    expect(names).toEqual(expect.arrayContaining([markup, `'${formula}`]));
  });

  test("the creation's Undo takes the new contact back, without the delete right", async ({
    page,
  }) => {
    const name = `${tag} Deshacer S.L.`;
    await signIn(page, sales);
    await newContact(page, { kind: c.kinds.company, name });
    const toast = page.getByRole("dialog").filter({ hasText: v.form.created });
    // By keyboard: in development the framework's indicator may cover the toast at 360 px.
    await toast.getByRole("button", { name: v.form.undo }).focus();
    await page.keyboard.press("Enter");
    const undo = page.getByRole("dialog", { name: v.undo.title });
    // Undoing a creation only removes it: nothing is overwritten, so no warning (round 2).
    await expect(undo.getByText(v.undo.overwriteWarning)).toHaveCount(0);
    await undo
      .getByRole("button", {
        // The ICU plural's "one" branch: "Deshacer en 1 registro".
        name: (/one \{([^}]*)\}/.exec(v.undo.apply)?.[1] ?? "").replace("#", "1"),
      })
      .click();
    await expect(page).toHaveURL(/\/crm\/contacts$/);
    await expect(page.getByRole("heading", { level: 1, name: c.plural })).toBeVisible();
    expect(await contactIdByName(name)).toBeUndefined();
  });

  test("a role that may not read deals gets the denied state for a deal's address", async ({
    page,
  }) => {
    await signIn(page, demoUser("warehouse"));
    await page.goto(`/crm/deals/${seeded.deal}`);
    await expect(page.getByRole("alert").filter({ hasText: v.denied.title })).toBeVisible();
    await expect(page.getByText("Reforma de oficinas")).toHaveCount(0);
    await page.goto("/crm/deals");
    await expect(page.getByRole("alert").filter({ hasText: v.denied.title })).toBeVisible();
    // Contacts it reads, but creates none: no "New", and the create page is denied too.
    await page.goto("/crm/contacts");
    await expect(page.getByRole("heading", { level: 1, name: c.plural })).toBeVisible();
    await expect(page.getByRole("link", { name: v.list.new })).toHaveCount(0);
    await page.goto("/crm/contacts/new");
    await expect(page.getByRole("alert").filter({ hasText: v.denied.title })).toBeVisible();
  });
});

test.describe("delete from the record page", () => {
  test.describe.configure({ timeout: 120_000 });

  test("asks first, goes back to the list, and the toast's Undo brings it back", async ({
    page,
  }) => {
    const name = `${tag} Eliminar S.L.`;
    const d = es.views.delete;
    // The salesperson creates it, and may not delete it: no "More actions" menu.
    await signIn(page, sales);
    const id = await newContact(page, { kind: c.kinds.company, name });
    await expect(page.getByRole("button", { name: d.more })).toHaveCount(0);

    await page.context().clearCookies();
    await signIn(page, demoUser("manager"));
    await page.goto(`/crm/contacts/${id}`);
    const more = page.getByRole("button", { name: d.more });
    await more.click();
    await page.getByRole("menuitem", { name: d.action }).click();
    const dialog = page.getByRole("dialog", { name: fill(d.title, { title: name }) });
    await expect(dialog).toBeVisible();
    // "Cancel" has the focus and keeps the record; the focus goes back to the menu's button.
    await expect(dialog.getByRole("button", { name: d.cancel })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(dialog).toBeHidden();
    await expect(more).toBeFocused();
    expect(await contactIdByName(name)).toBe(id);

    await more.click();
    await page.getByRole("menuitem", { name: d.action }).click();
    await dialog.getByRole("button", { name: d.confirm }).click();
    await expect(page).toHaveURL(/\/crm\/contacts$/);
    await expect(page.getByRole("heading", { level: 1, name: c.plural })).toBeVisible();
    expect(await contactIdByName(name)).toBeUndefined();
    const toast = page.getByRole("dialog").filter({ hasText: v.form.deleted });
    // By keyboard: in development the framework's indicator may cover the toast at 360 px.
    await toast.getByRole("button", { name: v.form.undo }).focus();
    await page.keyboard.press("Enter");
    const undo = page.getByRole("dialog", { name: v.undo.title });
    await undo
      .getByRole("button", {
        name: (/one \{([^}]*)\}/.exec(v.undo.apply)?.[1] ?? "").replace("#", "1"),
      })
      .click();
    await expect.poll(() => contactIdByName(name)).toBe(id);
  });
});

test.describe("activity due date and time (date-time picker)", () => {
  test.describe.configure({ timeout: 180_000 });
  let english: TempUser | undefined;

  test.afterAll(async () => {
    await deleteTempUser(english);
  });

  async function pickDue(page: Page, labels: typeof es.views.datePicker, due: string) {
    // Typed day and time, then the calendar by keyboard: one day later, a new time, done.
    const input = field(page, due);
    await input.fill("15/12/2026 08:00");
    await page
      .getByRole("button", { name: fill(labels.open, { field: due }) })
      .filter({ visible: true })
      .focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("grid")).toBeVisible();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Enter");
    // A native time input: the new time replaces the old one.
    const time = page.getByLabel(labels.time, { exact: true });
    await expect(time).toBeFocused();
    await time.fill("09:30");
    // "Listo" by keyboard (Tab inside a native time input moves between hours and minutes).
    await page.getByRole("button", { name: labels.done }).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("grid")).toBeHidden();
    await expect(input).toHaveValue("16/12/2026 09:30");
  }

  for (const locale of ["es", "en"] as const) {
    test(`picks, stores in UTC and filters by it (${locale})`, async ({ page }) => {
      const t = locale === "es" ? es : en;
      const crm = locale === "es" ? crmEs : crmEn;
      const title = `${tag} ${locale} llamada de seguimiento`;
      let user: { displayName: string } = sales;
      if (locale === "en") {
        english = await signInEnglish(page, "due");
        user = english;
      } else {
        await signIn(page, sales);
      }
      await page.goto("/crm/activities/new");
      await expect(
        page.getByRole("heading", {
          level: 1,
          name: fill(t.views.create.title, { model: crm.activity.singular }),
        }),
      ).toBeVisible();
      await choose(page, crm.activity.fields.kind, crm.activity.kinds.call);
      await field(page, crm.activity.fields.title).fill(title);
      await pickDue(page, t.views.datePicker, crm.activity.fields.due_at);
      await choose(page, crm.activity.fields.assigned_to, user.displayName);
      await page.getByRole("button", { name: t.views.form.save }).filter({ visible: true }).click();
      await createdId(page, "/crm/activities");
      await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
      // 09:30 in Madrid in December is 08:30 UTC; the page shows it back in local time.
      expect(await activityDueAt(title)).toBe("2026-12-16T08:30:00Z");
      await expect(field(page, crm.activity.fields.due_at)).toHaveValue("16/12/2026 09:30");

      // The list's date-time filter around it finds it; a later window does not.
      await page.goto(`/crm/activities?q=${encodeURIComponent(title)}`);
      await page
        .getByRole("button", { name: new RegExp(`^${t.views.filters.button}`) })
        .filter({ visible: true })
        .first()
        .click();
      const filters = page.getByRole("dialog", { name: t.views.filters.title });
      const from = filters.getByLabel(t.views.filters.from, { exact: true }).filter({
        visible: true,
      });
      await from.first().fill("16/12/2026 09:00");
      await filters.getByRole("button", { name: t.views.filters.apply }).click();
      await expect(page).toHaveURL(/due_at.*2026-12-16T08(%3A|:)00/);
      await expect(page.getByRole("link", { name: title }).filter({ visible: true })).toBeVisible();
      await page.goto(
        `/crm/activities?q=${encodeURIComponent(title)}&f[due_at][gte]=2026-12-16T09:00:00Z`,
      );
      await expect(page.getByText(t.views.list.noResultsTitle)).toBeVisible();
    });
  }
});

test.describe("translations and access", () => {
  let english: TempUser | undefined;

  test.afterAll(async () => {
    await deleteTempUser(english);
  });

  test("the CRM menu and a CRM palette command render in Spanish and in English", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const check = async (t: typeof es, menu: string, command: string) => {
      if (isMobile(page) || (page.viewportSize()?.width ?? 1280) < 1024) {
        await page.getByRole("button", { name: t.shell.nav.open }).click();
      }
      await expect(
        page.getByRole("link", { name: menu, exact: true }).filter({ visible: true }),
      ).toBeVisible();
      await page.keyboard.press("Escape");
      await page.keyboard.press("Control+k");
      await expect(page.getByRole("combobox", { name: t.shell.palette.input })).toBeFocused();
      await page.keyboard.type(command);
      await expect(
        page
          .getByRole("dialog", { name: t.shell.palette.title })
          .getByRole("option", { name: command }),
      ).toBeVisible();
      await page.keyboard.press("Escape");
    };
    await signIn(page, sales);
    await check(es, crmEs.menu.contacts, crmEs.palette.newContact);

    english = await signInEnglish(page, "menu");
    await check(en, crmEn.menu.contacts, crmEn.palette.newContact);
  });

  test("a guest asking for a CRM page is sent to sign in", async ({ playwright, baseURL }) => {
    const guest = await playwright.request.newContext({ baseURL });
    try {
      for (const path of ["/crm/contacts", `/crm/deals/${seeded.deal}`, "/crm/activities/new"]) {
        const answer = await guest.get(path, { maxRedirects: 0 });
        expect(answer.status(), path).toBe(307);
        expect(answer.headers().location, path).toBe(`/login?next=${encodeURIComponent(path)}`);
      }
    } finally {
      await guest.dispose();
    }
  });
});
