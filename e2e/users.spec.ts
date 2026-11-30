// Users list and form (stage 2.4): the generic list, record page and form of `core.user`
// (DIRECTRICES 1.6, 5.2–5.5, 14.1, 14.2; docs/design.md 11.2–11.4, 12, 13). Runs on desktop and
// mobile (360 px), light and dark, in Spanish.
import { readFile } from "node:fs/promises";

import { expect, test, type Page } from "@playwright/test";

import es from "../messages/es.json";

import { closeHelpers, demoUser, field, signIn } from "./helpers/auth";
import { removeStaleRuns } from "./helpers/cleanup";
import { csvRows } from "./helpers/csv";
import {
  closeUsersDb,
  deleteSeededUsers,
  displayNameOf,
  roleOf,
  runTag,
  seedUsers,
  userIdByEmail,
  type SeededUser,
} from "./helpers/users";

const v = es.views;
const u = es.models.core_user;
const xss = "<script>alert(1)</script>";

const isMobile = (page: Page) => (page.viewportSize()?.width ?? 1280) < 768;

async function noHorizontalScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

/** Rows (desktop table) or cards (mobile) of the list. */
function rowsOf(page: Page) {
  return isMobile(page)
    ? // The list in the page content, not the Settings navigation (a list of links too, inside
      // the shell's main landmark and hidden below 768 px).
      page
        .getByRole("main")
        .locator("ul li:not(nav li)")
        .filter({ has: page.locator("a") })
    : page.locator("table tbody tr");
}

async function search(page: Page, text: string): Promise<void> {
  await page.getByRole("searchbox", { name: v.list.searchLabel }).fill(text);
  await page.getByRole("searchbox", { name: v.list.searchLabel }).press("Enter");
  await expect(page).toHaveURL(new RegExp(`q=${text}`));
}

let tag: string;
let seeded: SeededUser[] = [];

test.beforeAll(async () => {
  await removeStaleRuns();
  tag = runTag();
  // 28 plain users + 1 with a formula name + 1 with markup: 30 rows → two pages of 25.
  seeded = await seedUsers(tag, [
    ...Array.from({ length: 28 }, (_, i) => ({
      name: `${tag} Usuario ${String(i + 1).padStart(2, "0")}`,
      role: i % 4 === 0 ? "warehouse" : "readonly",
    })),
    // A spreadsheet formula at the start of a cell (CSV escape) and markup (rendered as text).
    { name: `=HYPERLINK("http://x","${tag}")`, role: "sales" },
    { name: `${xss} ${tag}`, role: "sales" },
  ]);
});

test.afterAll(async () => {
  await deleteSeededUsers(seeded);
  await closeUsersDb();
  await closeHelpers();
});

test.describe("as the admin", () => {
  // Each test is several server round trips; a loaded machine needs more than 30 s.
  test.describe.configure({ timeout: 60_000 });
  test.beforeEach(async ({ page }) => {
    page.on("dialog", (dialog) => {
      throw new Error(`unexpected dialog: ${dialog.message()}`);
    });
    await signIn(page, demoUser("admin"));
  });

  test("searches, filters by role, sorts and pages through the list", async ({ page }) => {
    await page.goto("/settings/users");
    await expect(page.getByRole("heading", { level: 1, name: u.plural })).toBeVisible();
    await search(page, tag);
    await expect(
      page.getByText(
        v.list.range.replace("{first}", "1").replace("{last}", "25").replace("{total}", "30"),
      ),
    ).toBeVisible();
    await expect(rowsOf(page)).toHaveCount(25);
    await noHorizontalScroll(page);

    // Page 2.
    await page.getByRole("link", { name: v.list.next }).click();
    await expect(page).toHaveURL(/page=2/);
    await expect(rowsOf(page)).toHaveCount(5);

    // Filter: role = Almacén (7 users of this run).
    // A popover from 768 px, a bottom drawer below: the same dialog role and contents.
    await page.getByRole("button", { name: v.filters.button, exact: true }).click();
    await page.getByRole("dialog").getByRole("checkbox", { name: u.roles.warehouse }).check();
    await page.getByRole("dialog").getByRole("button", { name: v.filters.apply }).click();
    await expect(page).toHaveURL(/f%5Brole%5D%5Bin%5D=warehouse|f\[role\]\[in\]=warehouse/);
    await expect(page).not.toHaveURL(/page=2/);
    await expect(rowsOf(page)).toHaveCount(7);
    const chip = page.getByRole("link", {
      name: new RegExp(`^${v.filters.remove.replace("{filter}", "")}${u.fields.role}`),
    });
    await expect(chip).toBeVisible();

    // Sort by name, descending (header on desktop, sort select in the drawer on mobile).
    if (isMobile(page)) {
      await page
        .getByRole("button", { name: v.filters.buttonActive.replace("{count}", "1") })
        .click();
      await page.getByRole("dialog").getByRole("combobox", { name: v.filters.sort }).click();
      await page
        .getByRole("option", { name: v.list.sortDesc.replace("{field}", u.fields.display_name) })
        .click();
      await page.getByRole("dialog").getByRole("button", { name: v.filters.apply }).click();
    } else {
      const header = page.getByRole("link", {
        name: v.list.sortBy.replace("{field}", u.fields.display_name),
      });
      await header.click();
      await expect(page).toHaveURL(/dir=asc/);
      await page
        .getByRole("link", { name: v.list.sortBy.replace("{field}", u.fields.display_name) })
        .click();
      await expect(page.getByRole("columnheader", { name: u.fields.display_name })).toHaveAttribute(
        "aria-sort",
        "descending",
      );
    }
    await expect(page).toHaveURL(/dir=desc/);
    await expect(rowsOf(page).first()).toContainText(`${tag} Usuario 25`);

    // Removing the chip brings everyone back.
    await chip.click();
    await expect(rowsOf(page)).toHaveCount(25);
  });

  test("shows the last page for a page number past the end, with a correct range", async ({
    page,
  }) => {
    const range = (first: number, last: number, total: number) =>
      v.list.range
        .replace("{first}", String(first))
        .replace("{last}", String(last))
        .replace("{total}", String(total));
    await page.goto(`/settings/users?q=${tag}&page=999`);
    await expect(page.getByText(range(26, 30, 30))).toBeVisible();
    await expect(rowsOf(page)).toHaveCount(5);
    await expect(page.getByText(v.list.emptyText)).toHaveCount(0);
    await page.goto(`/settings/users?q=${encodeURIComponent(`${tag} Usuario 01`)}&page=999`);
    await expect(page.getByText(range(1, 1, 1))).toBeVisible();
    await expect(rowsOf(page)).toHaveCount(1);
    // An invalid page keeps the search: page 1 of the filtered list, not the whole list.
    await page.goto(`/settings/users?q=${tag}&page=0`);
    await expect(page.getByText(range(1, 25, 30))).toBeVisible();
    await expect(page.getByRole("searchbox", { name: v.list.searchLabel })).toHaveValue(tag);
  });

  test("exports the current filter as CSV, with formula values escaped", async ({ page }) => {
    await page.goto(`/settings/users?q=${tag}`);
    const download = page.waitForEvent("download");
    await page.getByRole("link", { name: v.list.export }).click();
    const file = await (await download).path();
    const csv = await readFile(file, "utf8");
    const { header, rows } = csvRows(csv);
    expect(header).toContain(u.fields.display_name);
    expect(rows).toHaveLength(30);
    expect(rows.map((row) => row[u.fields.display_name])).toContain(
      `'=HYPERLINK("http://x","${tag}")`,
    );
    // Escaped: a leading apostrophe, then quoted for its comma and quotes (DIRECTRICES 14.2).
    expect(csv).toContain(`"'=HYPERLINK(""http://x"",""${tag}"")"`);
    expect(csv).not.toMatch(/(^|[,;])"?=HYPERLINK/m);
    expect(csv).toContain(xss);
  });

  test("renders markup in names as text", async ({ page }) => {
    await page.goto(`/settings/users?q=${encodeURIComponent(xss)}`);
    await expect(page.getByText(`${xss} ${tag}`).filter({ visible: true }).first()).toBeVisible();
    // No script element was created from the name (the dialog handler would also fail the test).
    const injected = await page.evaluate(
      () =>
        [...document.scripts].filter((script) => script.textContent?.trim() === "alert(1)").length,
    );
    expect(injected).toBe(0);
  });

  test("edits a role, then undoes it from the toast with the overwrite warning", async ({
    page,
  }) => {
    const target = seeded[1] as SeededUser;
    await page.goto(`/settings/users?q=${encodeURIComponent(target.displayName)}`);
    await rowsOf(page).first().getByRole("link").first().click();
    await expect(page.getByRole("heading", { level: 1, name: target.displayName })).toBeVisible();
    await expect(page.getByRole("article").getByText(target.email)).toBeVisible();
    await noHorizontalScroll(page);

    await page.getByRole("combobox", { name: new RegExp(`^${u.fields.role}`) }).click();
    await page.getByRole("option", { name: u.roles.sales }).click();
    await page.getByRole("button", { name: v.form.save }).click();
    const toast = page.getByRole("dialog").filter({ hasText: v.form.saved });
    await expect(toast).toBeVisible();
    // Undo first: the toast stays 10 s (design.md 13.4), however loaded the machine is.
    await toast.getByRole("button", { name: v.form.undo }).click();
    expect(await roleOf(target.id)).toBe("sales");
    const dialog = page.getByRole("dialog", { name: v.undo.title });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText(v.undo.overwriteWarning)).toBeVisible();
    await expect(dialog.getByText(u.roles.sales)).toBeVisible();
    await dialog.getByRole("button", { name: /Deshacer en 1 registro/ }).click();
    await expect(dialog).toBeHidden();
    await expect.poll(() => roleOf(target.id)).toBe(target.role);
    await expect(
      page.getByRole("combobox", { name: new RegExp(`^${u.fields.role}`) }),
    ).toContainText(u.roles.readonly);
  });

  test("shows the localized error for an empty name and keeps the record unchanged", async ({
    page,
  }) => {
    const target = seeded[2] as SeededUser;
    await page.goto(`/settings/users?q=${encodeURIComponent(target.displayName)}`);
    await rowsOf(page).first().getByRole("link").first().click();
    const name = field(page, u.fields.display_name);
    await name.fill("");
    // Leaving the field validates it (on blur) and shows the message under it.
    await name.blur();
    await expect(page.getByText(es.validation.required)).toBeVisible();
    await expect(name).toHaveAttribute("aria-invalid", "true");
    // Saving is blocked and the focus goes back to the first invalid field.
    await page.getByRole("button", { name: v.form.save }).click();
    await expect(name).toBeFocused();
    await expect.poll(() => displayNameOf(target.id)).toBe(target.displayName);
  });

  test("works with the keyboard only, with visible focus", async ({ page }) => {
    const target = seeded[3] as SeededUser;
    await page.goto(`/settings/users?q=${encodeURIComponent(target.displayName)}`);
    // Tab to the record link and open it.
    let reached = false;
    for (let i = 0; i < 60 && !reached; i++) {
      await page.keyboard.press("Tab");
      // The record link: the name cell on desktop, the whole card below 768 px.
      reached = await page.evaluate(
        (name) =>
          document.activeElement?.tagName === "A" &&
          (document.activeElement.getAttribute("href") ?? "").startsWith("/settings/users/") &&
          (document.activeElement.textContent ?? "").startsWith(name),
        target.displayName,
      );
    }
    expect(reached).toBe(true);
    const outline = await page.evaluate(
      () => getComputedStyle(document.activeElement as Element).outlineStyle,
    );
    expect(outline).not.toBe("none");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { level: 1, name: target.displayName })).toBeVisible();

    // Tab to the name field, type, Tab to Save, Enter (past the menu's module entries too).
    for (let i = 0; i < 60; i++) {
      await page.keyboard.press("Tab");
      if (
        await page.evaluate(
          () => (document.activeElement as HTMLInputElement | null)?.name === "display_name",
        )
      )
        break;
    }
    await page.keyboard.press("End");
    await page.keyboard.type(" Teclado");
    for (let i = 0; i < 30; i++) {
      await page.keyboard.press("Tab");
      if (await page.evaluate(() => document.activeElement?.getAttribute("type") === "submit"))
        break;
    }
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog").filter({ hasText: v.form.saved })).toBeVisible();
    await expect(
      page.getByRole("heading", { level: 1, name: `${target.displayName} Teclado` }),
    ).toBeVisible();
  });
});

test.describe("dark mode", () => {
  test.use({ colorScheme: "dark" });

  test("renders the list and a record in the dark theme", async ({ page }) => {
    await signIn(page, demoUser("admin"));
    await page.goto(`/settings/users?q=${tag}`);
    await expect(rowsOf(page)).toHaveCount(25);
    const background = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    // --background dark is oklch(0.17 …): a dark colour, whatever the exact serialisation.
    expect(background).not.toMatch(/oklch\(0\.9|rgb\(249/);
    await noHorizontalScroll(page);
    await rowsOf(page).first().getByRole("link").first().click();
    await expect(page.getByRole("button", { name: v.form.save })).toBeVisible();
    await noHorizontalScroll(page);
  });
});

test.describe("as a sales user (no access to users)", () => {
  test("gets the permission-denied state on the list and on a direct record URL (IDOR)", async ({
    page,
  }) => {
    await signIn(page, demoUser("sales"));
    await page.goto("/settings/users");
    await expect(page.getByRole("heading", { name: v.denied.title })).toBeVisible();
    await expect(page.getByRole("table")).toHaveCount(0);
    await expect(page.getByText("admin@woodoo.test")).toHaveCount(0);

    const adminId = await userIdByEmail("admin@woodoo.test");
    await page.goto(`/settings/users/${adminId}`);
    await expect(page.getByRole("heading", { name: v.denied.title })).toBeVisible();
    const html = await page.content();
    expect(html).not.toContain("admin@woodoo.test");
    expect(html).not.toContain(demoUser("admin").displayName);

    const csv = await page.request.get(`/api/models/core.user/export`);
    expect(csv.status()).toBe(403);
    expect(await csv.text()).not.toContain("woodoo.test");
  });
});
