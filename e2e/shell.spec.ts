// The app shell end to end (stage 2.7a; DIRECTRICES 1.5, 4.3, 5.2, 5.3, 5.5, 14.1; docs/design.md
// 6.6, 8, 11.1, 11.6, 13.6) at 1280 px (sidebar), 800 px (tablet project: drawer) and 360 px
// (drawer), light and dark: navigation through the sidebar and the drawer, the command palette
// (Ctrl+K and Meta+K, a user found by name, "switch to dark", Settings), the permission-filtered
// menu and palette of a sales user, the language switch kept in the profile and the guest cookie
// on /login, a keyboard-only pass with visible focus, the theme rendered by the server, the
// collapsible sidebar, and the states inside the shell.
import { randomUUID } from "node:crypto";

import { expect, test, type Page } from "@playwright/test";

import en from "../messages/en.json";
import es from "../messages/es.json";
import crmEs from "../modules/crm/i18n/es.json";
import invEs from "../modules/inventory/i18n/es.json";
import billEs from "../modules/invoicing/i18n/es.json";
import salesEs from "../modules/sales/i18n/es.json";

import {
  closeHelpers,
  createTempUser,
  deleteTempUser,
  demoPassword,
  demoUser,
  profileLocale,
  signIn,
  type TempUser,
} from "./helpers/auth";
import { runTag } from "./helpers/users";

const sh = es.shell;

/** Below 1024 px the menu is a drawer (docs/design.md 8.1). */
const drawerMode = (page: Page) => (page.viewportSize()?.width ?? 1280) < 1024;

async function noHorizontalScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

const palette = (page: Page) => page.getByRole("dialog", { name: sh.palette.title });
const paletteInput = (page: Page) => page.getByRole("combobox", { name: sh.palette.input });
const drawer = (page: Page) => page.getByRole("dialog", { name: sh.nav.title });
const mainNav = (page: Page) => page.getByRole("navigation", { name: sh.nav.label });

async function setTheme(page: Page, theme: "light" | "dark"): Promise<void> {
  await page
    .context()
    .addCookies([
      { name: "woodoo_theme", value: theme, domain: "127.0.0.1", path: "/", httpOnly: true },
    ]);
}

/** Opens the menu (drawer below 1024 px) and returns the navigation landmark that holds it. */
async function openMenu(page: Page) {
  if (!drawerMode(page)) return mainNav(page);
  await page.getByRole("button", { name: sh.nav.open }).click();
  await expect(drawer(page)).toBeVisible();
  return drawer(page).getByRole("navigation", { name: sh.nav.label });
}

test.afterAll(async () => {
  await closeHelpers();
});

for (const theme of ["light", "dark"] as const) {
  // Tagged: the drawer's own flow, kept on the phone and tablet projects.
  test(`navigates through the ${theme} shell's menu and breadcrumbs @mobile @tablet`, async ({
    page,
  }) => {
    await setTheme(page, theme);
    await signIn(page, demoUser("admin"));
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await noHorizontalScroll(page);

    let nav = await openMenu(page);
    await expect(nav.getByRole("link", { name: sh.menu.dashboard })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await nav.getByRole("link", { name: sh.menu.settings }).click();
    await expect(page.getByRole("heading", { level: 1, name: es.settings.title })).toBeVisible();
    await expect(page).toHaveURL(/\/settings$/);
    if (drawerMode(page)) await expect(drawer(page)).toBeHidden();
    await noHorizontalScroll(page);

    await page.goto("/settings/users");
    await expect(
      page.getByRole("heading", { level: 1, name: es.settings.sections.users.title }),
    ).toBeVisible();
    if (drawerMode(page)) {
      // Below 1024 px the top bar names the page instead of the trail.
      await expect(
        page
          .getByRole("banner")
          .getByRole("paragraph")
          .filter({ hasText: es.settings.sections.users.title }),
      ).toBeVisible();
      await expect(page.getByRole("navigation", { name: sh.breadcrumbs })).toBeHidden();
    } else {
      const crumbs = page.getByRole("navigation", { name: sh.breadcrumbs });
      await expect(crumbs.getByRole("link", { name: sh.menu.dashboard })).toBeVisible();
      await expect(crumbs.getByRole("link", { name: sh.menu.settings })).toBeVisible();
      await expect(crumbs.getByText(es.settings.sections.users.title)).toHaveAttribute(
        "aria-current",
        "page",
      );
    }
    nav = await openMenu(page);
    await expect(nav.getByRole("link", { name: sh.menu.settings })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await nav.getByRole("link", { name: sh.menu.dashboard }).click();
    await expect(page).toHaveURL(/\/$/);
    // The dashboard's widgets (the crm module's, since stage 3b).
    await expect(page.getByRole("region", { name: sh.dashboard.widgets })).toBeVisible();
    await noHorizontalScroll(page);
  });
}

test("opens the palette with Ctrl+K and Meta+K, finds a user, switches to dark and opens Settings", async ({
  page,
}) => {
  await setTheme(page, "light");
  await signIn(page, demoUser("admin"));
  await page.keyboard.press("Control+k");
  await expect(palette(page)).toBeVisible();
  await expect(paletteInput(page)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(palette(page)).toBeHidden();
  await page.keyboard.press("Meta+k");
  await expect(palette(page)).toBeVisible();
  await noHorizontalScroll(page);

  // A person by name: the record search, then Enter on the highlighted result.
  const manager = demoUser("manager");
  await page.keyboard.type(manager.displayName.split(" ")[0] as string);
  const option = palette(page).getByRole("option", { name: new RegExp(`^${manager.displayName}`) });
  await expect(option).toBeVisible();
  await expect(option).toContainText(es.models.core_user.singular);
  await page.keyboard.press("Enter");
  await expect(palette(page)).toBeHidden();
  await expect(page).toHaveURL(/\/settings\/users\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { level: 1, name: manager.displayName })).toBeVisible();

  // An action: the dark theme, at once and kept.
  await page.keyboard.press("Control+k");
  await expect(paletteInput(page)).toBeFocused();
  await page.keyboard.type(sh.palette.commands.themeDark);
  await expect(
    palette(page).getByRole("option", { name: sh.palette.commands.themeDark }),
  ).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect
    .poll(
      async () => (await page.context().cookies()).find((c) => c.name === "woodoo_theme")?.value,
    )
    .toBe("dark");

  // Navigation: Settings from the menu entries.
  await page.keyboard.press("Control+k");
  await expect(paletteInput(page)).toBeFocused();
  await page.keyboard.type(sh.menu.settings);
  await expect(palette(page).getByRole("option", { name: sh.menu.settings }).first()).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/settings$/);
  await expect(page.getByRole("heading", { level: 1, name: es.settings.title })).toBeVisible();

  // Too short for records, a search with no match: both said in the live status.
  await page.keyboard.press("Control+k");
  await expect(paletteInput(page)).toBeFocused();
  await page.keyboard.type("z");
  await expect(palette(page).getByText(sh.palette.minChars.replace("{min}", "2"))).toBeVisible();
  await page.keyboard.type("qxw");
  // "No results" said once (user testing C01): the live status, not a second empty message.
  await expect(
    palette(page).getByText(sh.palette.results.replace(/{count, plural, =0 {([^}]*)}.*$/, "$1")),
  ).toBeVisible();
  await expect(palette(page).getByText(sh.palette.empty)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(palette(page)).toBeHidden();
});

test("a Ctrl+K pressed before the page is interactive opens the palette", async ({ page }) => {
  test.setTimeout(90_000);
  await signIn(page, demoUser("admin"));
  // Hold the page's JavaScript back until the key is pressed: only the HTML (and the shell's
  // small inline script, core/shell/early-shortcut.ts) is there when it happens.
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  // Scripts only: held stylesheets would block the inline scripts, and so the parser.
  const isScript = (url: URL) =>
    url.pathname.startsWith("/_next/static/chunks/") && url.pathname.endsWith(".js");
  await page.route(isScript, async (route) => {
    await held;
    await route.continue();
  });
  // The HTML is all there (DOMContentLoaded does not wait for the held async scripts).
  await page.goto("/settings", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("button", { name: sh.notifications.label })).toBeAttached();
  // The shell's tiny early script listens (it loads on its own, it is not held).
  await page.waitForFunction(
    () => (window as unknown as Record<string, unknown>).__woodooEarlyListening === true,
  );
  await page.keyboard.press("Control+k");
  // Nothing can open it yet: the shell is not interactive.
  await expect(palette(page)).toBeHidden();
  release();
  await expect(palette(page)).toBeVisible();
  await expect(paletteInput(page)).toBeFocused();
  await page.unroute(isScript);
  // Interactive now: the shell's own listener answers (and closes it).
  await page.keyboard.press("Control+k");
  await expect(palette(page)).toBeHidden();
});

test("the search field of the top bar opens the palette too", async ({ page }) => {
  await signIn(page, demoUser("admin"));
  const trigger = drawerMode(page)
    ? page.getByRole("button", { name: sh.search.open })
    : page.getByRole("button", { name: new RegExp(`^${sh.search.label.replace(/[.…]/g, ".")}`) });
  await trigger.click();
  await expect(palette(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(palette(page)).toBeHidden();
  await expect(trigger).toBeFocused();
});

test("shows the shortcut as Ctrl K, and as ⌘K on an Apple platform", async ({ page }) => {
  test.skip(drawerMode(page), "the search field with its hint exists from 1024 px");
  await signIn(page, demoUser("admin"));
  const field = page.getByRole("button", {
    name: new RegExp(`^${sh.search.label.replace(/[.…]/g, ".")}`),
  });
  await expect(field.locator("kbd")).toHaveText(sh.search.shortcut);
  // A Mac: the hint changes after hydration, in a key cap of the same width.
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "platform", { get: () => "MacIntel" });
  });
  await page.reload();
  const before = await field.boundingBox();
  await expect(field.locator("kbd")).toHaveText(sh.search.shortcutApple);
  expect(await field.boundingBox()).toEqual(before);
  await page.keyboard.press("Meta+k");
  await expect(palette(page)).toBeVisible();
});

test("shows a sales user only what they may open, and no users in the palette", async ({
  page,
}) => {
  await signIn(page, demoUser("sales"));
  const nav = await openMenu(page);
  // The CRM's entries (sales reads contacts, deals and activities) and the inventory's (sales reads
  // products, categories and stock moves), the sales orders, the invoices, nothing of the admin's.
  await expect(nav.getByRole("link")).toHaveText([
    sh.menu.dashboard,
    crmEs.menu.contacts,
    crmEs.menu.pipeline,
    crmEs.menu.activities,
    invEs.menu.products,
    invEs.menu.categories,
    invEs.menu.moves,
    invEs.menu.lowStock,
    salesEs.menu.quotations,
    salesEs.menu.orders,
    salesEs.menu.deliveries,
    billEs.menu.invoices,
    sh.menu.settings,
  ]);
  if (drawerMode(page)) await page.keyboard.press("Escape");

  await page.goto("/settings");
  const links = page.getByRole("main").getByRole("link");
  await expect(links.filter({ hasText: es.settings.sections.profile.title }).first()).toBeVisible();
  for (const key of ["company", "users", "customFields", "modules", "taxes"] as const) {
    await expect(links.filter({ hasText: es.settings.sections[key].title })).toHaveCount(0);
  }

  await page.keyboard.press("Control+k");
  const group = palette(page).getByRole("group", { name: sh.palette.groups.settings });
  await expect(
    group.getByRole("option", { name: es.settings.sections.profile.title }),
  ).toBeVisible();
  // …and their own access keys (every person manages theirs).
  await expect(
    group.getByRole("option", { name: es.settings.sections.accessKeys.title }),
  ).toBeVisible();
  await expect(group.getByRole("option")).toHaveCount(2);
  // A user the admin finds by name stays out of sight, and so does the sales user's own profile.
  await page.keyboard.type(demoUser("admin").displayName);
  await expect(
    palette(page).getByText(sh.palette.results.replace(/{count, plural, =0 {([^}]*)}.*$/, "$1")),
  ).toBeVisible();
  await expect(palette(page).getByRole("option")).toHaveCount(0);
  await page.keyboard.press("Escape");
});

test("keeps the language in the profile, and the guest's choice in a cookie", async ({ page }) => {
  test.setTimeout(90_000);
  let user: TempUser | undefined;
  try {
    user = await createTempUser(`${runTag()}-lang`, demoPassword);
    await signIn(page, user);
    if (drawerMode(page)) {
      await page
        .getByRole("button", { name: sh.user.open.replace("{name}", user.displayName) })
        .click();
    } else {
      await page.getByRole("button", { name: es.common.language }).click();
    }
    await page.getByRole("menuitemradio", { name: "English" }).click();
    const english = en.auth.home.greeting.replace("{name}", user.displayName);
    await expect(page.getByRole("heading", { level: 1, name: english })).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect.poll(() => profileLocale(user?.id ?? "")).toBe("en");
    await page.reload();
    await expect(page.getByRole("heading", { level: 1, name: english })).toBeVisible();

    // Signed out, the sign-in page stays in English (the cookie), and a guest switches back.
    await page
      .getByRole("button", { name: en.shell.user.open.replace("{name}", user.displayName) })
      .click();
    await page.getByRole("menuitem", { name: en.shell.user.signOut }).click();
    await expect(page.getByRole("heading", { name: en.auth.login.title })).toBeVisible();
    await page.getByRole("button", { name: "Español" }).click();
    await expect(page.getByRole("heading", { name: es.auth.login.title })).toBeVisible();
    await page.reload();
    await expect(page.getByRole("heading", { name: es.auth.login.title })).toBeVisible();
    expect((await page.context().cookies()).find((c) => c.name === "woodoo_locale")?.value).toBe(
      "es",
    );
    // The profile keeps English: the guest choice did not touch it.
    expect(await profileLocale(user.id)).toBe("en");
  } finally {
    await deleteTempUser(user);
  }
});

test("works with the keyboard alone: skip link, tab order, visible focus, Escape", async ({
  page,
}) => {
  await signIn(page, demoUser("admin"));
  await page.goto("/");
  // The dashboard's widgets (the crm module's, since stage 3b).
  await expect(page.getByRole("region", { name: sh.dashboard.widgets })).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: es.common.skipToContent })).toBeFocused();

  // Every stop of the shell, in visual order, shows its focus ring.
  const expected = drawerMode(page)
    ? [sh.nav.open, sh.search.open, sh.notifications.label]
    : [
        es.common.appName,
        sh.menu.dashboard,
        crmEs.menu.contacts,
        crmEs.menu.pipeline,
        crmEs.menu.activities,
        invEs.menu.products,
        invEs.menu.categories,
        invEs.menu.moves,
        invEs.menu.lowStock,
        // The admin holds the bulk right (stage 4b).
        invEs.menu.bulkEditor,
        salesEs.menu.quotations,
        salesEs.menu.orders,
        salesEs.menu.deliveries,
        billEs.menu.invoices,
        sh.menu.settings,
        sh.nav.collapse,
      ];
  for (const name of expected) {
    await page.keyboard.press("Tab");
    const focused = page.locator(":focus");
    await expect(focused).toHaveAccessibleName(new RegExp(name.replace(/[.…]/g, ".")));
    const outline = await focused.evaluate((element) => getComputedStyle(element).outlineStyle);
    expect(outline, name).not.toBe("none");
  }

  await page.keyboard.press("Control+k");
  await expect(palette(page)).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Escape");
  await expect(palette(page)).toBeHidden();

  if (drawerMode(page)) {
    const opener = page.getByRole("button", { name: sh.nav.open });
    await opener.focus();
    await page.keyboard.press("Enter");
    await expect(drawer(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(drawer(page)).toBeHidden();
    await expect(opener).toBeFocused();
  }

  // The skip link takes focus to the content.
  await page.goto("/settings");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(page.locator("#content")).toBeFocused();
});

test("renders the chosen theme on the server: no flash after a reload", async ({ page }) => {
  await signIn(page, demoUser("admin"));
  if (drawerMode(page)) {
    await page
      .getByRole("button", { name: sh.user.open.replace("{name}", demoUser("admin").displayName) })
      .click();
  } else {
    await page.getByRole("button", { name: es.common.theme.label }).click();
  }
  await page.getByRole("menuitemradio", { name: es.common.theme.dark }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect
    .poll(
      async () => (await page.context().cookies()).find((c) => c.name === "woodoo_theme")?.value,
    )
    .toBe("dark");
  // The HTML the server sends already says dark (no script decides it in the browser).
  const html = await (await page.request.get("/settings")).text();
  expect(html).toMatch(/<html[^>]*data-theme="dark"/);
  // The first paint after a reload is dark.
  await page.reload({ waitUntil: "commit" });
  await page.waitForSelector("body");
  const background = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  await page.context().clearCookies({ name: "woodoo_theme" });
  await page.reload();
  const light = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  expect(background).not.toBe(light);
});

test("collapses the sidebar to a rail and remembers it", async ({ page }) => {
  test.skip(drawerMode(page), "the sidebar exists from 1024 px");
  await signIn(page, demoUser("admin"));
  await page.getByRole("button", { name: sh.nav.collapse }).click();
  const aside = page.locator("aside[data-state]");
  await expect(aside).toHaveAttribute("data-state", "collapsed");
  // Icons only: the label stays the link's name and shows as a tooltip.
  const settings = mainNav(page).getByRole("link", { name: sh.menu.settings });
  await settings.hover();
  await expect(page.getByText(sh.menu.settings, { exact: true }).last()).toBeVisible();
  await page.reload();
  await expect(aside).toHaveAttribute("data-state", "collapsed");
  // By keyboard: in development the framework's indicator covers the rail's corner.
  await page.getByRole("button", { name: sh.nav.expand }).press("Enter");
  await expect(aside).toHaveAttribute("data-state", "expanded");
  await expect
    .poll(
      async () => (await page.context().cookies()).find((c) => c.name === "woodoo_sidebar")?.value,
    )
    .toBe("expanded");
});

test("shows permission-denied inside the shell", async ({ page }) => {
  await signIn(page, demoUser("sales"));
  await page.goto("/settings/company");
  await expect(page.getByRole("heading", { name: es.views.denied.title })).toBeVisible();
  await expect(page.getByRole("banner")).toBeVisible();
  await noHorizontalScroll(page);
});

test("shows not-found inside the shell", async ({ page }) => {
  await signIn(page, demoUser("admin"));
  await page.goto(`/settings/users/${randomUUID()}`);
  await expect(page.getByRole("heading", { level: 1, name: es.notFound.title })).toBeVisible();
  await expect(page.getByRole("link", { name: sh.notFound.home })).toBeVisible();
  // The shell is still there.
  await expect(page.getByRole("banner")).toBeVisible();
  await noHorizontalScroll(page);
  await page.getByRole("link", { name: sh.notFound.home }).click();
  await expect(page).toHaveURL(/\/$/);
});
