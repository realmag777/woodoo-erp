// The audit log page end to end (stage 2.7b; DIRECTRICES 3.4, 3.6, 5.2–5.5, 14.1, 14.2; docs/design.md
// 8.3, 11.2, 13.3) at 1280 px, 800 px (tablet project) and 360 px, light and dark: the admin
// changes a user's role, finds it in /settings/audit filtered by actor type and person, reads its
// before → after and undoes it from the drawer with the overwrite warning; CSV export of the
// filter with escaped values; the date filter through the picker with the keyboard alone; the
// list density kept after a reload; sales and readonly users get permission denied, an entry's URL
// included (IDOR), and an auditor without read on users gets no data of a user's entry.
import { readFile } from "node:fs/promises";

import { expect, test, type Page } from "@playwright/test";

import es from "../messages/es.json";

import { closeHelpers, demoUser, signIn } from "./helpers/auth";
import { removeStaleRuns } from "./helpers/cleanup";
import { csvRows } from "./helpers/csv";
import {
  closeUsersDb,
  deleteSeededUsers,
  lastAuditEntryOf,
  roleOf,
  runTag,
  seedUsers,
  type SeededUser,
} from "./helpers/users";

const a = es.audit;
const v = es.views;
const u = es.models.core_user;
const title = es.settings.sections.audit.title;

const isMobile = (page: Page) => (page.viewportSize()?.width ?? 1280) < 768;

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

/** Entries of the list: table rows from 768 px, cards below. */
function entriesOf(page: Page) {
  return isMobile(page)
    ? page
        .getByRole("main")
        .locator("ul li:not(nav li)")
        .filter({ has: page.locator("a"), visible: true })
    : // Visible only: after a client navigation Next.js may keep the previous page hidden.
      page.locator("table tbody tr").filter({ visible: true });
}

const filtersButton = (page: Page) =>
  page.getByRole("button", { name: new RegExp(`^${v.filters.button}`) }).filter({ visible: true });
const drawer = (page: Page) => page.getByRole("dialog", { name: a.drawer.title });

/** Today and yesterday in the browser's calendar (the picker's own "today"), as YYYY-MM-DD. */
async function browserDays(page: Page): Promise<{ today: string; yesterday: string }> {
  return page.evaluate(() => {
    const iso = (date: Date) =>
      `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
    const now = new Date();
    const before = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 12);
    return { today: iso(now), yesterday: iso(before) };
  });
}

const shown = (day: string) => day.split("-").reverse().join("/");

let tag: string;
let seeded: SeededUser[] = [];

test.beforeAll(async () => {
  await removeStaleRuns();
  tag = runTag();
  seeded = await seedUsers(tag, [
    { name: `${tag} Auditada clara`, role: "readonly" },
    { name: `${tag} Auditada oscura`, role: "readonly" },
    // A spreadsheet formula at the start of a cell (CSV escape, DIRECTRICES 14.2).
    { name: `=HYPERLINK("http://x","${tag}")`, role: "readonly" },
  ]);
});

test.afterAll(async () => {
  await deleteSeededUsers(seeded);
  await closeUsersDb();
  await closeHelpers();
});

test.describe("as the admin", () => {
  test.describe.configure({ timeout: 120_000 });

  for (const [index, theme] of (["light", "dark"] as const).entries()) {
    test(`finds a role change by actor type and person, reads it and undoes it (${theme})`, async ({
      page,
    }) => {
      const target = seeded[index] as SeededUser;
      await setTheme(page, theme);
      await signIn(page, demoUser("admin"));

      // The change: a role, through the user's form.
      await page.goto(`/settings/users/${target.id}`);
      await expect(page.getByRole("heading", { level: 1, name: target.displayName })).toBeVisible();
      await page.getByRole("combobox", { name: new RegExp(`^${u.fields.role}`) }).click();
      await page.getByRole("option", { name: u.roles.sales, exact: true }).click();
      await page.getByRole("button", { name: v.form.save }).click();
      await expect(page.getByRole("dialog").filter({ hasText: v.form.saved })).toBeVisible();
      await expect.poll(() => roleOf(target.id)).toBe("sales");

      // The audit page, from the Settings navigation (the section list below 768 px).
      await page.goto("/settings");
      await page
        .getByRole("link", { name: new RegExp(title) })
        .filter({ visible: true })
        .first()
        .click();
      await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await noHorizontalScroll(page);

      // Search by the run's tag, then filter: actor type "Persona" and the admin.
      await page.getByRole("searchbox", { name: v.list.searchLabel }).fill(target.displayName);
      await page.getByRole("searchbox", { name: v.list.searchLabel }).press("Enter");
      await expect(page).toHaveURL(/q=/);
      await filtersButton(page).click();
      const filters = page.getByRole("dialog", { name: v.filters.title });
      await filters.getByRole("checkbox", { name: a.actorTypes.human, exact: true }).check();
      await filters
        .getByRole("checkbox", { name: demoUser("admin").displayName, exact: true })
        .check();
      await filters.getByRole("button", { name: v.filters.apply }).click();
      await expect(page).toHaveURL(/f%5Bactor%5D%5Bin%5D=human|f\[actor\]\[in\]=human/);
      await expect(page).toHaveURL(/f%5Buser%5D%5Bin%5D=|f\[user\]\[in\]=/);
      await expect(
        page.getByRole("link", {
          name: v.filters.remove.replace("{filter}", `${a.filters.actor}: ${a.actorTypes.human}`),
        }),
      ).toBeVisible();
      await expect(entriesOf(page)).toHaveCount(1);
      await expect(entriesOf(page).first()).toContainText(a.actorTypes.human);
      await noHorizontalScroll(page);

      // The drawer: before → after of the role.
      await entriesOf(page).first().getByRole("link").first().click();
      await expect(page).toHaveURL(/entry=\d+/);
      await expect(drawer(page)).toBeVisible();
      const roleRow = drawer(page).getByRole("row", { name: new RegExp(`^${u.fields.role}`) });
      await expect(roleRow).toContainText(u.roles.readonly);
      await expect(roleRow).toContainText(u.roles.sales);
      await expect(drawer(page)).toContainText(demoUser("admin").displayName);
      await expect(drawer(page)).toContainText(a.actorTypes.human);
      // Long values wrap inside their cells: nothing scrolls sideways in the change table.
      const table = drawer(page).getByRole("table");
      expect(
        await table.evaluate(
          (element) =>
            (element.parentElement?.scrollWidth ?? 0) - (element.parentElement?.clientWidth ?? 0),
        ),
      ).toBeLessThanOrEqual(0);

      // Undo from the drawer: preview with the overwrite warning, then confirm.
      await drawer(page).getByRole("button", { name: a.drawer.undo }).click();
      const undo = page.getByRole("dialog", { name: v.undo.title });
      await expect(undo).toBeVisible();
      await expect(undo.getByText(v.undo.overwriteWarning)).toBeVisible();
      await undo.getByRole("button", { name: /Deshacer en 1 registro/ }).click();
      await expect(undo).toBeHidden();
      await expect.poll(() => roleOf(target.id)).toBe("readonly");
      // The operation is undone: no second undo.
      await expect(drawer(page)).toContainText(a.statuses.undone);
      await expect(drawer(page).getByRole("button", { name: a.drawer.undo })).toHaveCount(0);

      // Closing the drawer keeps the filters.
      await drawer(page).getByRole("button", { name: es.common.close }).click();
      await expect(drawer(page)).toBeHidden();
      await expect(page).not.toHaveURL(/entry=/);
      await expect(page).toHaveURL(/f%5Bactor%5D%5Bin%5D=human|f\[actor\]\[in\]=human/);
    });
  }

  test("exports the filtered list as CSV with escaped values", async ({ page }) => {
    await signIn(page, demoUser("admin"));
    await page.goto(`/settings/audit?q=${encodeURIComponent(tag)}&f[actor][in]=system`);
    await expect(entriesOf(page).first()).toBeVisible();
    const download = page.waitForEvent("download");
    await page.getByRole("link", { name: v.list.export }).click();
    const file = await (await download).path();
    const csv = await readFile(file, "utf8");
    const { header, rows } = csvRows(csv);
    expect(header).toEqual(Object.values(a.csv));
    // Seeded as a system job: one entry per seeded profile of this run.
    expect(rows).toHaveLength(3);
    expect(rows.every((row) => row[a.csv.actorType] === a.actorTypes.system)).toBe(true);
    expect(rows.map((row) => row[a.csv.record])).toContain(`'=HYPERLINK("http://x","${tag}")`);
    expect(csv).toContain(`"'=HYPERLINK(""http://x"",""${tag}"")"`);
    expect(csv).not.toMatch(/(^|[,;])"?=HYPERLINK/m);
  });

  test("filters by date with the picker, keyboard only", async ({ page }) => {
    await signIn(page, demoUser("admin"));
    await page.goto(`/settings/audit?q=${encodeURIComponent(tag)}`);
    await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
    const { today, yesterday } = await browserDays(page);

    await page.getByRole("searchbox", { name: v.list.searchLabel }).focus();
    await page.keyboard.press("Tab");
    await expect(filtersButton(page)).toBeFocused();
    await page.keyboard.press("Enter");
    const filters = page.getByRole("dialog", { name: v.filters.title });
    await expect(filters).toBeVisible();
    const from = filters.getByRole("textbox", { name: v.filters.from });
    for (let step = 0; step < 8; step++) {
      if (await from.evaluate((element) => element === document.activeElement)) break;
      await page.keyboard.press("Tab");
    }
    await expect(from).toBeFocused();

    // From: the calendar button, yesterday with the arrow keys, Enter.
    await page.keyboard.press("Tab");
    await expect(
      filters.getByRole("button", {
        name: v.datePicker.open.replace("{field}", `${a.filters.time} (${v.filters.from})`),
      }),
    ).toBeFocused();
    await page.keyboard.press("Enter");
    const calendar = page.getByRole("grid");
    await expect(calendar).toBeVisible();
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("Enter");
    await expect(calendar).toBeHidden();
    await expect(from).toHaveValue(shown(yesterday));
    await expect(from).toBeFocused();

    // To: today.
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    const to = filters.getByRole("textbox", { name: v.filters.to });
    await expect(to).toBeFocused();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("grid")).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(to).toHaveValue(shown(today));
    await expect(to).toBeFocused();

    // Enter in the field applies the filters.
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(
      new RegExp(`f(%5B|\\[)time(%5D|\\])(%5B|\\[)gte(%5D|\\])=${yesterday}`),
    );
    await expect(page).toHaveURL(
      new RegExp(`f(%5B|\\[)time(%5D|\\])(%5B|\\[)lte(%5D|\\])=${today}`),
    );
    await expect(
      page.getByRole("link", {
        name: v.filters.remove.replace(
          "{filter}",
          v.filters.chip.gte
            .replace("{field}", a.filters.time)
            .replace("{value}", shown(yesterday)),
        ),
      }),
    ).toBeVisible();
    // Today's seeded entries are in the range.
    await expect(entriesOf(page).first()).toBeVisible();
  });

  test("keeps the filters open with the field's error for a date that does not exist", async ({
    page,
  }) => {
    await signIn(page, demoUser("admin"));
    await page.goto(`/settings/audit?q=${encodeURIComponent(tag)}`);
    await filtersButton(page).click();
    const filters = page.getByRole("dialog", { name: v.filters.title });
    const from = filters.getByRole("textbox", { name: v.filters.from });
    await from.fill("31/02/2026");
    await filters.getByRole("button", { name: v.filters.apply }).click();
    // Not dropped silently: the panel stays, the error is under the field, the focus is there.
    await expect(filters).toBeVisible();
    await expect(filters.getByText(es.validation.invalidDate)).toBeVisible();
    await expect(from).toHaveAttribute("aria-invalid", "true");
    await expect(from).toBeFocused();
    await expect(page).not.toHaveURL(/time/);
    // Corrected, it applies.
    await from.fill("01/02/2026");
    await expect(filters.getByText(es.validation.invalidDate)).toHaveCount(0);
    await filters.getByRole("button", { name: v.filters.apply }).click();
    await expect(page).toHaveURL(/f(%5B|\[)time(%5D|\])(%5B|\[)gte(%5D|\])=2026-02-01/);
  });

  test("keeps the list density after a reload (cards below 768 px ignore it)", async ({ page }) => {
    await signIn(page, demoUser("admin"));
    await page.goto(`/settings/audit?q=${encodeURIComponent(tag)}`);
    const toggle = page.getByRole("button", { name: v.list.compact });
    if (isMobile(page)) {
      await expect(toggle).toBeHidden();
      await page.context().addCookies([
        {
          name: "woodoo_density",
          value: "compact",
          domain: "127.0.0.1",
          path: "/",
          httpOnly: true,
        },
      ]);
      await page.reload();
      const card = entriesOf(page).first().getByRole("link");
      expect((await card.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(56);
      return;
    }
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    const row = entriesOf(page).first();
    expect(Math.round((await row.boundingBox())?.height ?? 0)).toBe(40);
    await toggle.click();
    await expect(page.locator("html")).toHaveAttribute("data-density", "compact");
    await expect.poll(async () => Math.round((await row.boundingBox())?.height ?? 0)).toBe(32);
    // The server action has stored the choice.
    await expect
      .poll(
        async () =>
          (await page.context().cookies()).find((c) => c.name === "woodoo_density")?.value,
      )
      .toBe("compact");
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-density", "compact");
    await expect(page.getByRole("button", { name: v.list.compact })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(Math.round((await entriesOf(page).first().boundingBox())?.height ?? 0)).toBe(32);
    // The generic lists follow the same choice.
    await page.goto(`/settings/users?q=${encodeURIComponent(tag)}`);
    const userRow = page.locator("table tbody tr").filter({ visible: true }).first();
    await expect(userRow).toBeVisible();
    await expect.poll(async () => (await userRow.boundingBox())?.height ?? 99).toBeLessThan(40);
    await page.getByRole("button", { name: v.list.compact }).click();
    await expect(page.locator("html")).toHaveAttribute("data-density", "comfortable");
  });
});

test.describe("without the audit capability", () => {
  for (const role of ["sales", "readonly"] as const) {
    test(`${role}: permission denied, an entry's URL included (IDOR), no export`, async ({
      page,
    }) => {
      const entry = await lastAuditEntryOf("core.user", seeded[2]?.id as string);
      await signIn(page, demoUser(role));
      await page.goto("/settings/audit");
      await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
      await expect(page.getByText(v.denied.title)).toBeVisible();
      await expect(page.getByRole("table")).toHaveCount(0);
      await expect(page.getByRole("link", { name: v.list.export })).toHaveCount(0);

      await page.goto(`/settings/audit?entry=${entry}`);
      await expect(page.getByText(v.denied.title)).toBeVisible();
      await expect(drawer(page)).toHaveCount(0);
      await expect(page.getByText("HYPERLINK")).toHaveCount(0);

      const csv = await page.request.get("/api/audit/export");
      expect(csv.status()).toBe(403);
      // Not in the Settings navigation either.
      await page.goto("/settings");
      await expect(page.getByRole("link", { name: new RegExp(title) })).toHaveCount(0);
    });
  }

  test("an auditor without read on users gets no data of a user's entry (IDOR)", async ({
    page,
  }) => {
    const entry = await lastAuditEntryOf("core.user", seeded[2]?.id as string);
    await signIn(page, demoUser("manager"));
    await page.goto(`/settings/audit?entry=${entry}`);
    await expect(drawer(page)).toBeVisible();
    await expect(drawer(page).getByText(a.drawer.notFoundTitle)).toBeVisible();
    await expect(drawer(page).getByText("HYPERLINK")).toHaveCount(0);
    await expect(drawer(page).getByRole("table")).toHaveCount(0);
  });
});
