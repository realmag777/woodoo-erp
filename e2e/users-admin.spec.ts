// User administration end to end (stage 2.6b; DIRECTRICES 2.4, 2.6, 5.2, 8.2, 14.1, 14.3): an
// admin creates a user with the password-setup e-mail → the e-mail arrives in Mailpit → the
// person chooses a password and signs in → the admin deactivates them and their open session
// stops working → the admin reactivates them. Wrong input is refused with localized messages,
// the last active admin is refused, and other roles never see a user administration page.
// Runs on desktop and mobile (360 px), in Spanish; each run tags its users and removes them.
import { createHash } from "node:crypto";

import { expect, test, type Page } from "@playwright/test";

import es from "../messages/es.json";

import {
  clearAuthLimits,
  closeHelpers,
  demoUser,
  field,
  freshPassword,
  loginTexts,
  signIn,
  submitLogin,
} from "./helpers/auth";
import { removeStaleRuns } from "./helpers/cleanup";
import { guestSpanish } from "./helpers/guest-language";
import { latestMailTo, linkIn } from "./helpers/mailpit";
import {
  activeAdminCount,
  clearRateLimit,
  closeUsersDb,
  deleteUsersByTag,
  roleOf,
  runTag,
  userIdByEmail,
} from "./helpers/users";

const c = es.users.create;
const a = es.users.actions;
const u = es.models.core_user;

let tag: string;

test.beforeAll(async () => {
  await removeStaleRuns();
  tag = runTag();
  // This spec creates users as the demo admin, two projects and two runs in a row: start the
  // admin's hourly limit of user administration from zero (core/users/service.ts).
  const adminId = await userIdByEmail(demoUser("admin").email);
  await clearRateLimit(createHash("sha256").update(`users-admin:${adminId}`).digest("hex"));
});

test.afterAll(async () => {
  await deleteUsersByTag(tag);
  await closeUsersDb();
  await closeHelpers();
});

function createDialog(page: Page) {
  return page.getByRole("dialog", { name: c.title });
}

/** A control of the create dialog by its visible label (a required one shows "*"). */
function inDialog(page: Page, label: string) {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, (char) => `\\${char}`);
  return createDialog(page).getByLabel(new RegExp(`^${escaped}\\s*\\*?$`));
}

async function openCreate(page: Page): Promise<void> {
  await page.goto("/settings/users");
  await expect(page.getByRole("heading", { level: 1, name: u.plural })).toBeVisible();
  await expect(page.getByText(es.users.adminNote)).toBeVisible();
  await page.getByRole("button", { name: c.button }).first().click();
  await expect(createDialog(page)).toBeVisible();
}

test.describe("as the admin", () => {
  test.describe.configure({ timeout: 120_000 });

  test("creates a user with the setup e-mail; they choose a password and sign in; deactivation ends their session; reactivation lets them back", async ({
    page,
    browser,
  }, testInfo) => {
    const email = `${tag}-${testInfo.project.name}@woodoo.test`;
    const name = `${tag} Nueva ${testInfo.project.name}`;
    await signIn(page, demoUser("admin"));
    await openCreate(page);
    await inDialog(page, c.email).fill(email);
    await inDialog(page, c.displayName).fill(name);
    await createDialog(page)
      .getByRole("combobox", { name: new RegExp(`^${c.role}`) })
      .click();
    await page.getByRole("option", { name: u.roles.sales, exact: true }).click();
    // The language starts at the company's default (another spec may change that default while
    // this runs: any enabled language); the access mode at the setup e-mail.
    await expect(
      createDialog(page).getByRole("combobox", { name: new RegExp(`^${c.locale}`) }),
    ).toHaveText(new RegExp(`^(?:${u.locales.es}|${u.locales.en})$`));
    // Spanish for them, whatever the default is now (their greeting is checked below).
    await createDialog(page)
      .getByRole("combobox", { name: new RegExp(`^${c.locale}`) })
      .click();
    await page.getByRole("option", { name: u.locales.es, exact: true }).click();
    await expect(
      createDialog(page).getByRole("combobox", { name: new RegExp(`^${c.access}`) }),
    ).toHaveText(c.accessInvite);
    await createDialog(page).getByRole("button", { name: c.submit }).click();
    await expect(page.getByText(c.invited)).toBeVisible();
    await expect(createDialog(page)).toBeHidden();

    // The e-mail, then the person's own browser.
    const html = await latestMailTo(email);
    expect(html.replace(/\s+/g, " ")).toContain(es.email.invite.intro);
    const link = linkIn(html, "/reset-password");
    expect(link).toContain("type=invite");
    const person = await browser.newContext({ storageState: guestSpanish });
    const theirs = await person.newPage();
    try {
      await theirs.goto(link);
      await expect(theirs.getByRole("heading", { level: 1 })).toHaveText(es.auth.reset.setupTitle);
      const chosen = freshPassword();
      await field(theirs, es.auth.reset.password).fill(chosen);
      await field(theirs, es.auth.reset.confirm).fill(chosen);
      await theirs.getByRole("button", { name: es.auth.reset.submit }).click();
      await expect(theirs).toHaveURL(/\/login$/);
      await clearAuthLimits(email);
      await submitLogin(theirs, email, chosen);
      const greeting = es.auth.home.greeting.replace("{name}", name);
      await expect(theirs.getByRole("heading", { level: 1, name: greeting })).toBeVisible({
        timeout: 15_000,
      });

      // The admin deactivates them: their open session stops at its next request.
      const userId = await userIdByEmail(email);
      await page.goto(`/settings/users/${userId}`);
      await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
      await page.getByRole("button", { name: a.deactivate }).click();
      const confirm = page.getByRole("dialog", { name: a.deactivateTitle.replace("{name}", name) });
      await expect(confirm.getByText(a.deactivateText)).toBeVisible();
      await confirm.getByRole("button", { name: a.deactivateConfirm }).click();
      await expect(page.getByText(a.deactivated)).toBeVisible();
      await expect(page.getByRole("button", { name: a.reactivate })).toBeVisible();

      await theirs.reload();
      await expect(theirs).toHaveURL(/\/login/);
      await expect(theirs.getByRole("heading", { level: 1, name: greeting })).toHaveCount(0);
      // Nor can they sign in again while inactive.
      await clearAuthLimits(email);
      await theirs.goto("/login");
      await submitLogin(theirs, email, chosen);
      await expect(theirs.getByTestId("form-alert")).toHaveText(es.auth.errors.invalidCredentials);

      // Reactivated: the dialog says what does not come back; then they sign in again.
      await page.getByRole("button", { name: a.reactivate }).click();
      const back = page.getByRole("dialog", { name: a.reactivateTitle.replace("{name}", name) });
      await expect(back.getByText(a.reactivateText)).toBeVisible();
      await back.getByRole("button", { name: a.reactivateConfirm }).click();
      await expect(page.getByText(a.reactivated)).toBeVisible();
      await clearAuthLimits(email);
      await submitLogin(theirs, email, chosen);
      await expect(theirs.getByRole("heading", { level: 1, name: greeting })).toBeVisible({
        timeout: 15_000,
      });

      // The admin sends them a password reset e-mail.
      // Only after a confirmation that names who gets it (round 2, L09).
      await page.getByRole("button", { name: a.sendReset }).click();
      const asking = page.getByRole("dialog", { name: a.resetTitle.replace("{name}", name) });
      await expect(asking.getByText(a.resetText)).toBeVisible();
      await asking.getByRole("button", { name: a.resetConfirm }).click();
      await expect(page.getByText(a.resetSent)).toBeVisible();
      // The newest e-mail to them, once it is the reset one (the invitation came first).
      await expect
        .poll(async () => linkIn(await latestMailTo(email), "/reset-password"), {
          timeout: 20_000,
        })
        .toContain("type=recovery");
    } finally {
      await person.close();
    }
  });

  test("refuses a wrong e-mail and a taken one with localized messages", async ({
    page,
  }, testInfo) => {
    await signIn(page, demoUser("admin"));
    await openCreate(page);
    await inDialog(page, c.email).fill("no-es-un-correo");
    await inDialog(page, c.displayName).fill(`${tag} Errónea ${testInfo.project.name}`);
    await createDialog(page).getByRole("button", { name: c.submit }).click();
    await expect(createDialog(page).getByText(es.validation.emailInvalid)).toBeVisible();
    await expect(inDialog(page, c.email)).toBeFocused();

    // A password typed here must meet the policy.
    await createDialog(page)
      .getByRole("combobox", { name: new RegExp(`^${c.access}`) })
      .click();
    await page.getByRole("option", { name: c.accessPassword }).click();
    await inDialog(page, c.email).fill(`${tag}-corta-${testInfo.project.name}@woodoo.test`);
    await inDialog(page, c.password).fill("corta1");
    await createDialog(page).getByRole("button", { name: c.submit }).click();
    await expect(
      createDialog(page).getByText(es.validation.passwordTooShort.replace("{min}", "12")),
    ).toBeVisible();

    // The server refuses an e-mail that already has an account.
    await inDialog(page, c.email).fill(demoUser("sales").email);
    await inDialog(page, c.password).fill(freshPassword());
    await createDialog(page).getByRole("button", { name: c.submit }).click();
    await expect(createDialog(page).getByText(es.users.errors.emailTaken)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(createDialog(page)).toBeHidden();
  });

  test("is refused deactivating or demoting the last active admin, with the reason", async ({
    page,
  }) => {
    // Only the demo admin is an active admin here; otherwise this test would deactivate it.
    expect(await activeAdminCount()).toBe(1);
    const admin = demoUser("admin");
    const adminId = await userIdByEmail(admin.email);
    await signIn(page, admin);
    await page.goto(`/settings/users/${adminId}`);
    await expect(page.getByText(es.users.adminNote)).toBeVisible();

    await page.getByRole("button", { name: a.deactivate }).click();
    const confirm = page.getByRole("dialog", {
      name: a.deactivateTitle.replace("{name}", admin.displayName),
    });
    await confirm.getByRole("button", { name: a.deactivateConfirm }).click();
    await expect(confirm.getByText(es.users.errors.lastAdmin)).toBeVisible();
    await confirm.getByRole("button", { name: a.cancel }).click();
    await expect(confirm).toBeHidden();

    // The form: another role for the last admin is refused the same way.
    await page.getByRole("combobox", { name: new RegExp(`^${u.fields.role}`) }).click();
    await page.getByRole("option", { name: u.roles.manager, exact: true }).click();
    await page.getByRole("button", { name: es.views.form.save }).click();
    await expect(page.getByText(es.users.errors.lastAdmin)).toBeVisible();
    expect(await roleOf(adminId)).toBe("admin");
    expect(await activeAdminCount()).toBe(1);
  });
});

test.describe("as a sales user", () => {
  test("cannot create, deactivate or reach any user administration", async ({ page }) => {
    await signIn(page, demoUser("sales"));
    await page.goto("/settings/users");
    await expect(page.getByRole("heading", { name: es.views.denied.title })).toBeVisible();
    await expect(page.getByRole("button", { name: c.button })).toHaveCount(0);
    const adminId = await userIdByEmail(demoUser("admin").email);
    await page.goto(`/settings/users/${adminId}`);
    await expect(page.getByRole("heading", { name: es.views.denied.title })).toBeVisible();
    await expect(page.getByRole("button", { name: a.deactivate })).toHaveCount(0);
    await expect(page.getByRole("button", { name: a.sendReset })).toHaveCount(0);
    expect(await page.content()).not.toContain(demoUser("admin").email);
    await page.goto("/settings/modules");
    await expect(page.getByRole("heading", { name: es.views.denied.title })).toBeVisible();
    await expect(page.getByText(es.settings.modules.emptyTitle)).toHaveCount(0);
  });
});

test("a sign-in page has no way to sign up", async ({ page }) => {
  await page.goto("/login");
  await expect(page.getByRole("button", { name: loginTexts.submit })).toBeVisible();
  await expect(page.getByRole("link", { name: /regist|sign up|crear cuenta/i })).toHaveCount(0);
});
