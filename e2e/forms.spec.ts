// Form details of stage 2.7b (DIRECTRICES 3.2, 4.4, 5.2, 5.3; docs/design.md 11.4, 13.5) at
// 1280 px, 800 px (tablet project) and 360 px, light and dark: a custom date field set through
// the date picker (locale text, keyboard in the calendar, stored as YYYY-MM-DD) with a wrong date
// refused first; and the error summary of a form with more than 6 fields (the company form),
// whose links move the focus to their fields. The company form is never saved here.
import { expect, test, type Page } from "@playwright/test";

import es from "../messages/es.json";

import { closeHelpers, demoUser, field, signIn } from "./helpers/auth";
import { removeStaleRuns } from "./helpers/cleanup";
import {
  closeCustomFieldsDb,
  createUserField,
  profileCustomValue,
  removeDefinitions,
} from "./helpers/custom-fields";
import {
  closeUsersDb,
  deleteSeededUsers,
  displayNameOf,
  runTag,
  seedUsers,
  type SeededUser,
} from "./helpers/users";

const v = es.views;
const u = es.models.core_user;
const s = es.models.core_settings.fields;

async function setTheme(page: Page, theme: "light" | "dark"): Promise<void> {
  await page
    .context()
    .addCookies([
      { name: "woodoo_theme", value: theme, domain: "127.0.0.1", path: "/", httpOnly: true },
    ]);
}

async function noHorizontalScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

/** Tomorrow in the browser's calendar: YYYY-MM-DD and as the Spanish input shows it. */
async function tomorrow(page: Page): Promise<{ iso: string; text: string }> {
  const iso = await page.evaluate(() => {
    const now = new Date();
    const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 12);
    return `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, "0")}-${String(next.getDate()).padStart(2, "0")}`;
  });
  return { iso, text: iso.split("-").reverse().join("/") };
}

let tag: string;
let key: string;
let label: string;
let seeded: SeededUser[] = [];

test.beforeAll(async () => {
  await removeStaleRuns();
  tag = runTag();
  key = `alta_${tag}`;
  label = `Fecha de alta ${tag}`;
  await createUserField(key, "date", { es: label, en: `Start date ${tag}` });
  seeded = await seedUsers(tag, [
    { name: `${tag} Fecha clara`, role: "readonly" },
    { name: `${tag} Fecha oscura`, role: "readonly" },
    { name: `${tag} Nombre largo`, role: "readonly" },
  ]);
});

test.afterAll(async () => {
  await removeDefinitions([key]);
  await deleteSeededUsers(seeded);
  await closeCustomFieldsDb();
  await closeUsersDb();
  await closeHelpers();
});

test.describe.configure({ timeout: 90_000 });

for (const [index, theme] of (["light", "dark"] as const).entries()) {
  test(`sets a custom date field through the picker, after a wrong date is refused (${theme})`, async ({
    page,
  }) => {
    const target = seeded[index] as SeededUser;
    await setTheme(page, theme);
    await signIn(page, demoUser("admin"));
    await page.goto(`/settings/users/${target.id}`);
    await expect(page.getByRole("heading", { level: 1, name: target.displayName })).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);

    // A date that does not exist: refused on blur, in Spanish.
    const input = field(page, label);
    await expect(input).toHaveAttribute("placeholder", v.datePicker.placeholder);
    await input.fill("31/02/2026");
    await input.blur();
    await expect(page.getByText(es.validation.invalidDate)).toBeVisible();

    // The picker: the calendar opens on today; the arrow keys move, Enter picks.
    await page.getByRole("button", { name: v.datePicker.open.replace("{field}", label) }).click();
    const calendar = page.getByRole("grid");
    await expect(calendar).toBeVisible();
    await noHorizontalScroll(page);
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Enter");
    await expect(calendar).toBeHidden();
    const next = await tomorrow(page);
    await expect(input).toHaveValue(next.text);
    await expect(input).toBeFocused();

    await page.getByRole("button", { name: v.form.save }).click();
    await expect(page.getByRole("dialog").filter({ hasText: v.form.saved })).toBeVisible();
    await expect.poll(() => profileCustomValue(target.id, key)).toBe(next.iso);
    await page.reload();
    await expect(field(page, label)).toHaveValue(next.text);
  });
}

test("shows an error summary on a long form, whose links focus their fields", async ({ page }) => {
  await signIn(page, demoUser("admin"));
  await page.goto("/settings/company");
  const name = field(page, s.company_name);
  const taxId = field(page, s.tax_id);
  await expect(name).toBeVisible();

  // One click on Save, straight from the field being edited: the field's own blur validation must
  // not move the button away under the pointer (the press keeps the focus in the field).
  await name.fill("");
  await taxId.fill("X123");
  await expect(taxId).toBeFocused();
  await page.getByRole("button", { name: v.form.save }).click();

  const summary = page
    .getByRole("alert")
    .filter({ has: page.getByRole("heading", { name: plural(v.form.summary.title, 2) }) });
  await expect(summary).toBeVisible();
  const links = summary.getByRole("link");
  await expect(links).toHaveCount(2);
  await expect(links.nth(0)).toHaveText(`${s.company_name}: ${es.validation.required}`);
  await expect(links.nth(1)).toContainText(`${s.tax_id}: `);

  // Focus goes to the first invalid field (design.md 13.5); the links reach the others.
  await expect(name).toBeFocused();
  await links.nth(1).click();
  await expect(taxId).toBeFocused();
  await links.nth(0).focus();
  await page.keyboard.press("Enter");
  await expect(name).toBeFocused();
  await noHorizontalScroll(page);

  // "Cancel" restores the stored values and clears the summary (nothing is saved here): one click
  // from a field just made invalid. On phones it sits in the sticky bar under the dev server's
  // indicator, so the keyboard presses it there.
  await taxId.fill("X1234");
  const cancel = page.getByRole("button", { name: v.form.cancel });
  if ((page.viewportSize()?.width ?? 1280) < 768) {
    await cancel.focus();
    await page.keyboard.press("Enter");
  } else {
    await cancel.click();
  }
  await expect(summary).toHaveCount(0);
  await expect(name).not.toHaveValue("");
});

test("one click submits a dialog form after editing a field (create user)", async ({ page }) => {
  const c = es.users.create;
  await signIn(page, demoUser("admin"));
  await page.goto("/settings/users");
  await page.getByRole("button", { name: c.button }).first().click();
  const dialog = page.getByRole("dialog", { name: c.title });
  await expect(dialog).toBeVisible();
  // A required field's label ends with "*" (hidden from screen readers).
  const email = dialog.getByLabel(new RegExp(`^${c.email}\\s*\\*?$`));
  const name = dialog.getByLabel(new RegExp(`^${c.displayName}\\s*\\*?$`));

  // Straight from the field to the button: the click submits, errors appear, focus goes to the
  // first invalid field; nothing is created.
  await email.fill("no-es-un-correo");
  await dialog.getByRole("button", { name: c.submit }).click();
  await expect(dialog.getByText(es.validation.required)).toBeVisible();
  await expect(email).toBeFocused();
  await expect(email).toHaveAttribute("aria-invalid", "true");

  // Again with one field fixed: one click, the remaining error keeps the dialog open.
  await name.fill(`${tag} Diálogo`);
  await dialog.getByRole("button", { name: c.submit }).click();
  await expect(email).toBeFocused();
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: c.cancel }).click();
  await expect(dialog).toBeHidden();
});

/** The "other" form of an ICU plural message, with # replaced. */
function plural(message: string, count: number): string {
  const other = /other \{([^}]*)\}/.exec(message)?.[1] ?? message;
  return other.replace("#", String(count));
}

/**
 * The undo dialog at any width: nothing scrolls sideways, and the field's label is never split
 * mid-word by a long value next to it (its text sits on one line).
 */
async function expectTidyUndoDialog(page: Page): Promise<void> {
  const dialog = page.getByRole("dialog", { name: v.undo.title });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText(v.undo.overwriteWarning)).toBeVisible();
  const label = dialog.getByRole("rowheader", { name: u.fields.display_name });
  await expect(label).toBeVisible();
  const lines = await label.evaluate((cell) => {
    const range = document.createRange();
    range.selectNodeContents(cell);
    return new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size;
  });
  expect(lines).toBe(1);
  const overflow = await dialog.evaluate((element) => element.scrollWidth - element.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  for (const table of await dialog.getByRole("table").all()) {
    expect(
      await table.evaluate((element) => element.scrollWidth - element.clientWidth),
    ).toBeLessThanOrEqual(0);
  }
}

// Tagged: the touch tap on Save and the toast's Undo, kept on the phone and tablet projects.
test("the undo dialog keeps labels whole next to a long value (toast and audit drawer) @mobile @tablet", async ({
  page,
}, testInfo) => {
  const target = seeded[2] as SeededUser;
  const long = `Ferreteria${tag}${"X".repeat(90)}`;
  await signIn(page, demoUser("admin"));
  await page.goto(`/settings/users/${target.id}`);
  const name = field(page, u.fields.display_name);
  await name.fill(long);
  // Touch screens (mobile, tablet projects): a tap on Save that submits gives the focus up, so
  // the on-screen keyboard closes. A mouse click keeps it in the field.
  const touch = testInfo.project.use.hasTouch === true;
  const save = page.getByRole("button", { name: v.form.save });
  // The input before the save: the page refresh after it remounts the field with the stored value.
  const before = await name.elementHandle();
  if (touch) await save.tap();
  else await save.click();
  const toast = page.getByRole("dialog").filter({ hasText: v.form.saved });
  await expect(toast).toBeVisible();
  await expect.poll(() => displayNameOf(target.id)).toBe(long);
  // Only once the refresh has landed (the old input is gone) is the focus checked: it must not
  // pass by being early.
  await expect.poll(() => before?.evaluate((element) => element.isConnected)).toBe(false);
  await expect(name).toHaveValue(long);
  if (touch) {
    // Not in the field (the keyboard stays closed), not lost on the page: on the heading (13.6).
    await expect(name).not.toBeFocused();
    await expect(page.getByRole("main").getByRole("heading", { level: 1 })).toBeFocused();
  } else await expect(name).toBeFocused();

  // From the record page: the toast's Undo.
  await toast.getByRole("button", { name: v.form.undo }).click();
  await expectTidyUndoDialog(page);
  await page
    .getByRole("dialog", { name: v.undo.title })
    .getByRole("button", { name: v.undo.cancel })
    .click();

  // From the audit log: the drawer's "Undo operation", then confirm.
  await page.goto(`/settings/audit?q=${encodeURIComponent(`Ferreteria${tag}`)}&f[actor][in]=human`);
  const entry = page.locator("main a[href*='entry=']").filter({ visible: true }).first();
  await entry.click();
  const drawer = page.getByRole("dialog", { name: es.audit.drawer.title });
  await expect(drawer).toBeVisible();
  await drawer.getByRole("button", { name: es.audit.drawer.undo }).click();
  await expectTidyUndoDialog(page);
  await page
    .getByRole("dialog", { name: v.undo.title })
    .getByRole("button", { name: /Deshacer en 1 registro/ })
    .click();
  await expect.poll(() => displayNameOf(target.id)).toBe(target.displayName);
});
