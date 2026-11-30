// No CSP violation on the generic list, record and form pages (DIRECTRICES 14.7, docs/design.md
// 4.2): the `prod` project runs this against a production build, where styles need the nonce,
// and opens what may inject styles — popover, select, drawer-free dialog, toast.
import { expect, test, type Page } from "@playwright/test";

import es from "../messages/es.json";

import { closeHelpers, demoUser, signIn } from "./helpers/auth";
import {
  closeUsersDb,
  deleteSeededUsers,
  runTag,
  seedUsers,
  type SeededUser,
} from "./helpers/users";

const v = es.views;

async function watch(page: Page): Promise<string[]> {
  const problems: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") problems.push(message.text());
  });
  page.on("pageerror", (error) => problems.push(error.message));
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

let target: SeededUser;

test.beforeAll(async () => {
  const tag = runTag();
  [target] = (await seedUsers(tag, [{ name: `${tag} CSP`, role: "readonly" }])) as [SeededUser];
});

test.afterAll(async () => {
  await deleteSeededUsers(target ? [target] : []);
  await closeUsersDb();
  await closeHelpers();
});

test("users list, filters, record form, toast and undo dialog raise no CSP violation", async ({
  page,
}) => {
  // Many steps, each a server round trip; on a loaded machine they need more than 30 s.
  test.setTimeout(90_000);
  const problems = await watch(page);
  await signIn(page, demoUser("admin"));
  await page.goto("/settings/users");
  await expect(
    page.getByRole("heading", { level: 1, name: es.models.core_user.plural }),
  ).toBeVisible();

  await page.getByRole("button", { name: v.filters.button, exact: true }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();
  // A select popup: rows per page from 768 px (below, the page size is not offered).
  if ((page.viewportSize()?.width ?? 1280) >= 768) {
    await page.getByRole("combobox", { name: v.list.rowsPerPage }).click();
    await expect(page.getByRole("listbox")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("listbox")).toBeHidden();
  }

  // A user of this test only (projects run at the same time): find it by search and open the
  // visible link (the name cell on desktop, the card below 768 px).
  await page.goto(`/settings/users?q=${encodeURIComponent(target.displayName)}`);
  await page
    .locator("a[href^='/settings/users/']")
    .filter({ visible: true, hasText: target.displayName })
    .first()
    .click();
  await expect(page.getByRole("heading", { level: 1, name: target.displayName })).toBeVisible();
  await page
    .getByRole("combobox", { name: new RegExp(`^${es.models.core_user.fields.locale}`) })
    .click();
  await page.getByRole("option", { name: "English" }).click();
  await page.getByRole("button", { name: v.form.save }).click();
  const toast = page.getByRole("dialog").filter({ hasText: v.form.saved });
  await toast.getByRole("button", { name: v.form.undo }).click();
  const dialog = page.getByRole("dialog", { name: v.undo.title });
  await expect(dialog.getByText(v.undo.overwriteWarning)).toBeVisible();
  await dialog.getByRole("button", { name: /Deshacer en 1 registro/ }).click();
  await expect(dialog).toBeHidden();

  // User administration (2.6b): the deactivate confirmation, opened and cancelled.
  const actions = es.users.actions;
  await page.getByRole("button", { name: actions.deactivate }).click();
  const confirm = page.getByRole("dialog", {
    name: actions.deactivateTitle.replace("{name}", target.displayName),
  });
  await expect(confirm.getByText(actions.deactivateText)).toBeVisible();
  await confirm.getByRole("button", { name: actions.cancel }).click();
  await expect(confirm).toBeHidden();

  // "Create user": the dialog and its selects, closed without creating anyone.
  const create = es.users.create;
  await page.goto("/settings/users");
  await page.getByRole("button", { name: create.button }).first().click();
  const form = page.getByRole("dialog", { name: create.title });
  await form.getByRole("combobox", { name: new RegExp(`^${create.role}`) }).click();
  await page.getByRole("option", { name: es.models.core_user.roles.warehouse }).click();
  await form.getByRole("combobox", { name: new RegExp(`^${create.access}`) }).click();
  await page.getByRole("option", { name: create.accessPassword }).click();
  await expect(form.getByText(create.accessPasswordHelp)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(form).toBeHidden();

  expect(problems).toEqual([]);
});

test("custom fields page: dialog, selects, switches and preview raise no CSP violation", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const c = es.customFields;
  const problems = await watch(page);
  await signIn(page, demoUser("admin"));
  await page.goto("/settings/custom-fields");
  await page.getByRole("button", { name: c.add }).click();
  const dialog = page.getByRole("dialog", { name: c.form.createTitle });
  await dialog.getByRole("textbox", { name: /^Etiqueta \(Español\)/ }).fill("CSP");
  await dialog.getByRole("combobox", { name: c.form.type }).click();
  await page.getByRole("option", { name: c.types.multichoice, exact: true }).click();
  await dialog.getByRole("switch", { name: c.form.searchable }).click();
  // An invalid option (no value) comes back as a field error: preview, nothing written.
  await dialog.getByRole("button", { name: c.form.review }).click();
  await expect(dialog.getByText(c.form.fixErrors)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  expect(problems).toEqual([]);
});
