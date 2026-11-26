// The record timeline, notes with @mentions and the notifications bell (stage 2.8; DIRECTRICES 5.2,
// 8.2, 12, 14.2; docs/design.md 11.1, 11.3, 13.2–13.4), on a user's record page: a side panel from
// 1280 px, the "Actividad" tab below. The admin edits the user and sees old → new; mentions a
// colleague in a note — the colleague's bell shows 1, opening it leads to the note, then it is
// read; "Mark all as read"; the bell shows a refused state once the record is no longer readable;
// the Notes / Changes filter; hostile text stays text with safe links; agent and integration
// actors.
//
// Only people who read users may be mentioned on a user's record, and only admins do by default:
// the colleague is a second admin created for the run (no role permission is changed). While it
// exists the demo admin is not the only one, so the timeline projects run after every other
// project (playwright.config.ts); a run that dies leaves it to removeStaleRuns.
import { expect, test, type Locator, type Page } from "@playwright/test";

import es from "../messages/es.json";

import {
  closeHelpers,
  createTempUser,
  deleteTempUser,
  demoUser,
  freshPassword,
  signIn,
  signOut,
  type TempUser,
} from "./helpers/auth";
import { removeStaleRuns } from "./helpers/cleanup";
import {
  closeTimelineDb,
  deleteNotesOf,
  mentionBySystem,
  seedKeyActors,
  setRoleBySystem,
} from "./helpers/timeline";
import {
  closeUsersDb,
  deleteSeededUsers,
  runTag,
  seedUsers,
  userIdByEmail,
  type SeededUser,
} from "./helpers/users";

const tl = es.timeline;
const bell = es.shell.notifications;
const v = es.views;
const u = es.models.core_user;

const admin = demoUser("admin");

let tag: string;
let target: SeededUser;
let adminId: string;
/** The colleague mentioned in the run: a second admin, with a password of its own. */
let colleague: TempUser;
let colleaguePassword: string;

const wide = (page: Page) => (page.viewportSize()?.width ?? 1280) >= 1280;

function panel(page: Page) {
  return page.getByRole("complementary", { name: tl.region });
}

/** The user's record page with the timeline in view (the tab below 1280 px). */
async function openRecord(page: Page, query = ""): Promise<void> {
  await page.goto(`/settings/users/${target.id}${query}`);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  if (!wide(page)) {
    await page
      .getByRole("navigation", { name: v.record.tabs })
      .getByRole("link", { name: tl.tab })
      .click();
    await expect(page).toHaveURL(/tab=activity/);
  }
  await expect(panel(page).getByRole("heading", { name: tl.title })).toBeVisible();
}

function composer(page: Page) {
  return panel(page).getByRole("combobox", { name: tl.composer.label });
}

async function addNote(page: Page, text: string): Promise<void> {
  await composer(page).fill(text);
  await panel(page).getByRole("button", { name: tl.composer.submit }).click();
  await expect(page.getByRole("dialog").filter({ hasText: tl.note.added })).toBeVisible();
}

async function noHorizontalScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

function bellButton(page: Page) {
  return page.getByRole("banner").getByRole("button", { name: new RegExp(`^${bell.label}`) });
}

/** A tap on touch screens (the mobile and tablet projects), a click elsewhere. */
async function press(target: Locator): Promise<void> {
  if (test.info().project.use.hasTouch) await target.tap();
  else await target.click();
}

/** Opens the bell's list (a popover from 1024 px, a drawer below) with one press. */
async function openBell(page: Page): Promise<void> {
  await press(bellButton(page));
  await expect(page.getByRole("heading", { name: bell.title })).toBeVisible();
}

test.describe.configure({ mode: "serial", timeout: 90_000 });

test.beforeAll(async () => {
  await removeStaleRuns();
  tag = runTag();
  [target] = (await seedUsers(tag, [{ name: `${tag} Persona Actividad`, role: "warehouse" }])) as [
    SeededUser,
  ];
  adminId = await userIdByEmail(admin.email);
  colleaguePassword = freshPassword();
  colleague = await createTempUser(tag, colleaguePassword, "admin");
  await seedKeyActors(target.id, adminId, {
    agent: `Asistente IA ${tag}`,
    integration: `Tienda online ${tag}`,
  });
});

test.afterAll(async () => {
  if (target) await deleteNotesOf(target.id);
  await deleteSeededUsers(target ? [target] : []);
  await deleteTempUser(colleague);
  await closeTimelineDb();
  await closeUsersDb();
  await closeHelpers();
});

test.beforeEach(async ({ page }) => {
  page.on("dialog", (dialog) => {
    throw new Error(`unexpected dialog: ${dialog.message()}`);
  });
});

test("an edit shows on the timeline as old → new, with the agent and integration actors", async ({
  page,
}) => {
  await signIn(page, admin);
  await page.goto(`/settings/users/${target.id}`);
  const name = page
    .getByLabel(new RegExp(`^${u.fields.display_name}\\s*\\*?$`))
    .filter({ visible: true });
  await name.fill(`${tag} Persona Editada`);
  await page.getByRole("button", { name: v.form.save }).click();
  await expect(page.getByRole("dialog").filter({ hasText: v.form.saved })).toBeVisible();

  await openRecord(page);
  const change = panel(page)
    .locator("li[data-entry=change]")
    .filter({ hasText: `${tag} Persona Editada` })
    .first();
  await expect(change).toContainText(admin.displayName);
  await expect(change).toContainText(tl.summary.updated);
  await expect(change).toContainText(`${u.fields.display_name}: ${tag} Persona Actividad`);
  await expect(change.getByText("→")).toBeVisible();

  // Its menu's "Undo" opens the preview; closing the dialog gives the focus back to the menu's
  // trigger, not to the page (docs/design.md 13.6).
  const menu = change.getByRole("button", { name: tl.entry.menu });
  await menu.click();
  await page.getByRole("menuitem", { name: tl.entry.undo }).click();
  await expect(page.getByRole("dialog", { name: v.undo.title })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: v.undo.title })).toBeHidden();
  await expect(menu).toBeFocused();

  // Seeded entries of keys: the key's name with its owner, and the kind of actor.
  const agent = panel(page)
    .locator("li[data-entry=change]")
    .filter({ hasText: `Asistente IA ${tag}` });
  await expect(agent).toContainText(`Asistente IA ${tag} (de ${admin.displayName})`);
  await expect(agent).toContainText(es.audit.actorTypes.agent);
  await expect(agent).toContainText("Nombre A");
  const integration = panel(page)
    .locator("li[data-entry=change]")
    .filter({ hasText: `Tienda online ${tag}` });
  await expect(integration).toContainText(es.audit.actorTypes.integration);
  await noHorizontalScroll(page);
});

test("a note refuses empty text, then mentions a colleague, whose bell leads to it", async ({
  page,
}) => {
  await signIn(page, admin);
  await openRecord(page);

  // Wrong input: an empty note is refused with the limits.
  await panel(page).getByRole("button", { name: tl.composer.submit }).click();
  await expect(panel(page).getByRole("alert")).toHaveText(
    tl.errors.bodyLength.replace("{max}", "5000"),
  );

  // "@" opens the picker of people who can read users; Enter picks the highlighted one.
  await composer(page).fill(`Revisa este perfil, @${tag}`);
  await expect(composer(page)).toHaveAttribute("aria-expanded", "true");
  const option = page.getByRole("option", { name: colleague.displayName });
  await expect(option).toBeVisible();
  await composer(page).press("Enter");
  await expect(composer(page)).toHaveValue(`Revisa este perfil, @${colleague.displayName} `);
  // Picked: the list closes and stays closed while typing on.
  await expect(composer(page)).toHaveAttribute("aria-expanded", "false");
  await composer(page).press("End");
  await composer(page).pressSequentially("gracias");
  await expect(composer(page)).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByRole("listbox")).toHaveCount(0);
  await panel(page).getByRole("button", { name: tl.composer.submit }).click();
  await expect(page.getByRole("dialog").filter({ hasText: tl.note.added })).toBeVisible();
  const note = panel(page).locator("li[data-entry=note]").filter({ hasText: "Revisa este perfil" });
  await expect(note.locator(`[data-mention]`)).toHaveText(`@${colleague.displayName}`);
  await signOut(page);

  // The colleague: one unread mention.
  await signIn(page, colleague, "/login", colleaguePassword);
  await expect(bellButton(page)).toHaveAccessibleName(
    bell.labelUnread.replace(/\{count, plural.*$/, "1 sin leer"),
  );
  await expect(page.getByTestId("notifications-badge")).toHaveText("1");
  await openBell(page);
  const item = page
    .getByRole("button")
    .filter({ hasText: bell.mentioned.replace("{name}", admin.displayName) })
    .first();
  await expect(item).toContainText("Revisa este perfil");
  await expect(item).toContainText(`${tag} Persona Editada`);
  await press(item);
  await expect(page).toHaveURL(new RegExp(`/settings/users/${target.id}\\?tab=activity#note-`));
  await expect(
    panel(page).locator("li[data-entry=note]").filter({ hasText: "Revisa este perfil" }),
  ).toBeVisible();
  // Opening it marked it read.
  await expect(page.getByTestId("notifications-badge")).toHaveCount(0);
  await noHorizontalScroll(page);

  // Another mention, then "Mark all as read".
  await mentionBySystem(target.id, colleague.id);
  await page.reload();
  await expect(page.getByTestId("notifications-badge")).toHaveText("1");
  await openBell(page);
  await press(page.getByRole("button", { name: bell.markAll }));
  await expect(page.getByTestId("notifications-badge")).toHaveCount(0);
  // Marked, and the list stays open.
  await expect(page.getByRole("heading", { name: bell.title })).toBeVisible();
  await expect(page.getByRole("button", { name: bell.markAll })).toHaveCount(0);
  await expect(page.getByRole("status").filter({ hasText: bell.markedAll })).toBeAttached();
  await page.keyboard.press("Escape");

  // Without read on users (now read-only) the item stays, with no text and no link.
  await setRoleBySystem(colleague.id, "readonly");
  await page.goto("/");
  await openBell(page);
  const refused = page.getByRole("button").filter({ hasText: bell.refused });
  await expect(refused.first()).toBeVisible();
  await expect(page.getByText("Revisa este perfil")).toHaveCount(0);
  await press(refused.first());
  await expect(page).toHaveURL(/\/$/);
});

test("filters notes and changes", async ({ page }) => {
  await signIn(page, admin);
  await openRecord(page);
  const group = panel(page).getByRole("group", { name: tl.filters.label });
  await group.getByRole("button", { name: tl.filters.notes }).click();
  await expect(group.getByRole("button", { name: tl.filters.notes })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(panel(page).locator("li[data-entry=note]").first()).toBeVisible();
  await expect(panel(page).locator("li[data-entry=change]")).toHaveCount(0);
  await group.getByRole("button", { name: tl.filters.changes }).click();
  await expect(panel(page).locator("li[data-entry=change]").first()).toBeVisible();
  await expect(panel(page).locator("li[data-entry=note]")).toHaveCount(0);
  await group.getByRole("button", { name: tl.filters.all }).click();
  await expect(panel(page).locator("li[data-entry=note]").first()).toBeVisible();
  await expect(panel(page).locator("li[data-entry=change]").first()).toBeVisible();
});

test("renders a hostile note as text with a safe link", async ({ page }) => {
  await signIn(page, admin);
  await openRecord(page);
  const body = "<script>alert(1)</script> **x** https://example.com javascript:alert(1)";
  await addNote(page, body);
  const note = panel(page).locator("li[data-entry=note]").filter({ hasText: "**x**" });
  // The text itself (the paragraph after it is the "editable until" hint).
  await expect(note.locator("p").first()).toHaveText(body);
  await expect(note).toContainText(tl.note.editHint.split("{time}")[0] as string);
  const link = note.getByRole("link", { name: "https://example.com" });
  await expect(link).toHaveAttribute("href", "https://example.com/");
  await expect(link).toHaveAttribute("rel", "noopener noreferrer nofollow");
  await expect(link).toHaveAttribute("target", "_blank");
  await expect(note.getByRole("link")).toHaveCount(1);
  const scripts = await page.evaluate(
    () => [...document.scripts].filter((script) => script.textContent?.includes("alert(1)")).length,
  );
  expect(scripts).toBe(0);
  await expect(note.locator("strong, b, em")).toHaveCount(0);

  // A right-to-left override before a link cannot make it read as another address.
  const trick = "Pago:\u202E https://evil.example/moc.knabruoy//:sptth";
  await addNote(page, trick);
  const tricked = panel(page).locator("li[data-entry=note]").filter({ hasText: "Pago:" });
  const trickLink = tricked.getByRole("link");
  await expect(trickLink).toHaveAttribute("href", "https://evil.example/moc.knabruoy//:sptth");
  expect(await trickLink.innerText()).toBe(await trickLink.getAttribute("href"));
  await expect(tricked.locator("bdi[dir=ltr] > a")).toHaveCount(1);
  expect(await tricked.locator("p").first().innerText()).not.toContain("\u202E");

  // The author's note menu: delete asks first, then offers undo.
  await note.getByRole("button", { name: tl.note.menu }).click();
  await page.getByRole("menuitem", { name: tl.note.delete }).click();
  const confirm = page.getByRole("dialog", { name: tl.note.deleteTitle });
  await expect(confirm.getByRole("button", { name: tl.note.cancel })).toBeFocused();
  await confirm.getByRole("button", { name: tl.note.deleteConfirm }).click();
  await expect(page.getByRole("dialog").filter({ hasText: tl.note.deleted })).toBeVisible();
  await expect(note).toHaveCount(0);
});
