// Turning the crm module off and on at runtime (DIRECTRICES 1.7, brief 3 criterion 5): disabled,
// its menu entries, pages (the not-found state), palette commands and record results, and its
// Settings section disappear; enabled again, all of them come back. Plus the record-level IDOR of a
// contact's address for a role without read on contacts (every role reads contacts by default, so
// the warehouse role's level is lowered for the test and put back). Both change what every other
// spec relies on: this file runs in its own project, after all the others, one test at a time.
import { expect, test, type Page } from "@playwright/test";

import es from "../messages/es.json";
import crmEs from "../modules/crm/i18n/es.json";
import billEs from "../modules/invoicing/i18n/es.json";
import salesEs from "../modules/sales/i18n/es.json";

import { closeHelpers, demoUser, signIn } from "./helpers/auth";
import {
  closeCrmDb,
  lowerLevelForSpec,
  recordSharedChange,
  restoreSharedState,
  seeded,
} from "./helpers/crm";

test.describe.configure({ mode: "serial", timeout: 180_000 });

const s = es.settings.modules;
const moduleName = crmEs.module.name;
const seededCompany = "Construcciones Levante S.L.";

const sidebar = (page: Page) => page.getByRole("navigation", { name: es.shell.nav.label });
const palette = (page: Page) => page.getByRole("dialog", { name: es.shell.palette.title });

/** Each server bundle reads module states with a short cache (10 s): retry until it shows. */
async function eventually(check: () => Promise<void>): Promise<void> {
  await expect(check).toPass({ timeout: 45_000, intervals: [1_000, 2_000, 3_000] });
}

async function toggle(page: Page, enabled: boolean, name = moduleName): Promise<void> {
  await page.goto("/settings/modules");
  const control = page.getByRole("switch", { name: s.switch.replace("{name}", name) });
  await expect(control).toHaveAttribute("aria-checked", enabled ? "false" : "true");
  await control.click();
  if (!enabled) {
    const dialog = page.getByRole("dialog", { name: s.disableTitle.replace("{name}", name) });
    await dialog.getByRole("button", { name: s.disableConfirm.replace("{name}", name) }).click();
  }
  await expect(
    page.getByRole("dialog").filter({ hasText: enabled ? s.enabledDone : s.disabledDone }),
  ).toBeVisible();
  await expect(control).toHaveAttribute("aria-checked", enabled ? "true" : "false");
}

/** Types into the palette and checks whether an option shows (a record or a command). */
async function paletteShows(
  page: Page,
  text: string,
  option: string | RegExp,
  shown: boolean,
): Promise<void> {
  await page.keyboard.press("Control+k");
  await expect(page.getByRole("combobox", { name: es.shell.palette.input })).toBeFocused();
  await page.keyboard.type(text);
  const options = palette(page).getByRole("option", { name: option });
  if (shown) {
    await expect(options.first()).toBeVisible();
  } else {
    // "No results" once the record search has answered — and still none a moment later.
    await expect(palette(page).getByText(es.shell.palette.empty)).toBeVisible();
    await page.waitForTimeout(1_500);
    await expect(options).toHaveCount(0);
  }
  await page.keyboard.press("Escape");
  await expect(palette(page)).toBeHidden();
}

test.afterAll(async () => {
  // Whatever happened, what this spec changed is put back (and only that: helpers/crm.ts).
  await restoreSharedState();
  await closeCrmDb();
  await closeHelpers();
});

test("disabling the module hides it everywhere; enabling it brings it back", async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 1280) < 1024, "the sidebar is the desktop's");
  await signIn(page, demoUser("admin"));
  const companyUrl = `/crm/contacts/${seeded.company}`;
  const modulePaths = [
    "/crm/contacts",
    companyUrl,
    "/crm/contacts/new",
    "/settings/crm-stages",
    "/settings/crm-stages/new",
    "/crm/pipeline",
    "/crm/activities/mine",
  ];
  const widget = (title: string) => page.getByRole("heading", { level: 2, name: title });

  // On: menu, list, palette command and record, Settings section, card tabs.
  await expect(sidebar(page).getByRole("link", { name: crmEs.menu.contacts })).toBeVisible();
  await paletteShows(page, "Construcciones", new RegExp(seededCompany), true);
  await expect(widget(crmEs.widgets.openDeals.title)).toBeVisible();

  // Noted first: a run that dies before the switch back leaves it for the next global setup.
  // Sales needs this module (and invoicing needs sales): off first, on again last (DIRECTRICES 1.7).
  recordSharedChange({ kind: "module", module: "invoicing" });
  await toggle(page, false, billEs.module.name);
  recordSharedChange({ kind: "module", module: "sales" });
  await toggle(page, false, salesEs.module.name);
  recordSharedChange({ kind: "module", module: "crm" });
  await toggle(page, false);
  // Every page of the module answers a real 404 (the proxy's short cache may take a moment).
  await eventually(async () => {
    for (const path of modulePaths) {
      const answer = await page.request.get(path, { maxRedirects: 0 });
      expect(answer.status(), path).toBe(404);
    }
  });
  // The 404 is the not-found page outside the shell.
  for (const path of ["/crm/contacts", companyUrl, "/crm/deals/new"]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1, name: es.notFound.title })).toBeVisible();
  }
  // In the shell: no menu entry, no palette command or record.
  await page.goto("/");
  await expect(sidebar(page).getByRole("link").first()).toBeVisible();
  await expect(sidebar(page).getByRole("link", { name: crmEs.menu.contacts })).toHaveCount(0);
  await expect(sidebar(page).getByRole("link", { name: crmEs.menu.pipeline })).toHaveCount(0);
  await expect(sidebar(page).getByRole("link", { name: crmEs.menu.activities })).toHaveCount(0);
  // No widget of the module on the dashboard.
  await expect(widget(crmEs.widgets.openDeals.title)).toHaveCount(0);
  await expect(widget(crmEs.widgets.myOverdue.title)).toHaveCount(0);
  await paletteShows(page, "Construcciones", new RegExp(seededCompany), false);
  await paletteShows(page, crmEs.palette.newContact, crmEs.palette.newContact, false);
  await page.goto("/settings");
  await expect(page.getByRole("link", { name: crmEs.settings.stages.title })).toHaveCount(0);
  await page.goto("/settings/crm-stages");
  await expect(page.getByRole("heading", { level: 1, name: es.notFound.title })).toBeVisible();

  await toggle(page, true);
  await toggle(page, true, salesEs.module.name);
  await toggle(page, true, billEs.module.name);
  await eventually(async () => {
    for (const path of modulePaths) {
      const answer = await page.request.get(path, { maxRedirects: 0 });
      expect(answer.status(), path).toBe(200);
    }
  });
  await eventually(async () => {
    await page.goto(companyUrl);
    await expect(page.getByRole("heading", { level: 1, name: seededCompany })).toBeVisible({
      timeout: 2_000,
    });
  });
  const tabs = page.getByRole("navigation", { name: es.views.record.tabs });
  await expect(tabs.getByRole("link", { name: crmEs.tabs.deals })).toBeVisible();
  await expect(tabs.getByRole("link", { name: crmEs.tabs.activities })).toBeVisible();
  await expect(sidebar(page).getByRole("link", { name: crmEs.menu.contacts })).toBeVisible();
  await paletteShows(page, "Construcciones", new RegExp(seededCompany), true);
  await paletteShows(page, crmEs.palette.newContact, crmEs.palette.newContact, true);
  await page.goto("/");
  await expect(widget(crmEs.widgets.openDeals.title)).toBeVisible();
  await page.goto("/settings");
  await expect(
    page.getByRole("link", { name: crmEs.settings.stages.title }).filter({ visible: true }).first(),
  ).toBeVisible();
});

test("a role without read on contacts gets the denied state for a contact's address", async ({
  page,
}) => {
  test.skip((page.viewportSize()?.width ?? 1280) < 1024, "one screen size is enough here");
  await lowerLevelForSpec("warehouse", "crm.contact", "none");
  try {
    await signIn(page, demoUser("warehouse"));
    await page.goto(`/crm/contacts/${seeded.company}`);
    await expect(page.getByRole("alert").filter({ hasText: es.views.denied.title })).toBeVisible();
    await expect(page.getByText(seededCompany)).toHaveCount(0);
    await expect(sidebar(page).getByRole("link", { name: crmEs.menu.contacts })).toHaveCount(0);
  } finally {
    await restoreSharedState();
  }
});
