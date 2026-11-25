// No CSP violation, console error or failed request on a record page with its timeline, and with
// the notifications bell open (DIRECTRICES 14.7, docs/design.md 4.2): the `prod` project runs this
// against a production build, where styles need the nonce. It opens the timeline panel, the
// mention picker of the note's text area, a note's menu and its delete confirmation, the undo
// toast, and the bell. Writes one note on a user seeded for the run, removed
// afterwards.
import { expect, test, type Page } from "@playwright/test";

import es from "../messages/es.json";

import { closeHelpers, demoUser, signIn } from "./helpers/auth";
import { closeTimelineDb, deleteNotesOf } from "./helpers/timeline";
import {
  closeUsersDb,
  deleteSeededUsers,
  runTag,
  seedUsers,
  type SeededUser,
} from "./helpers/users";

const tl = es.timeline;

let target: SeededUser;

async function watch(page: Page): Promise<string[]> {
  const problems: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") problems.push(message.text());
  });
  page.on("pageerror", (error) => problems.push(error.message));
  page.on("response", (response) => {
    if (response.status() >= 400) problems.push(`${response.status()} ${response.url()}`);
  });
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

test.beforeAll(async () => {
  const tag = runTag();
  [target] = (await seedUsers(tag, [{ name: `${tag} Persona CSP`, role: "readonly" }])) as [
    SeededUser,
  ];
});

test.afterAll(async () => {
  if (target) await deleteNotesOf(target.id);
  await deleteSeededUsers(target ? [target] : []);
  await closeTimelineDb();
  await closeUsersDb();
  await closeHelpers();
});

test("the timeline and the bell raise no CSP violation and no console error", async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 1280) < 1280, "the side panel shows from 1280 px");
  test.setTimeout(120_000);
  const problems = await watch(page);
  await signIn(page, demoUser("admin"));
  await page.goto(`/settings/users/${target.id}`);
  const panel = page.getByRole("complementary", { name: tl.region });
  await expect(panel.getByRole("heading", { name: tl.title })).toBeVisible();

  // The mention picker (on a user's record only admins may be mentioned, the author excluded).
  const composer = panel.getByRole("combobox", { name: tl.composer.label });
  await composer.fill("Hola @Zz");
  await expect(composer).toHaveAttribute("aria-expanded", "true");
  await expect(panel.getByRole("status").filter({ hasText: tl.mention.empty })).toBeVisible();
  await composer.press("Escape");
  await expect(composer).toHaveAttribute("aria-expanded", "false");
  await composer.fill("Nota de la prueba CSP https://example.com");
  await panel.getByRole("button", { name: tl.composer.submit }).click();
  await expect(page.getByRole("dialog").filter({ hasText: tl.note.added })).toBeVisible();

  // Filters, the note's menu and the delete confirmation.
  await panel.getByRole("button", { name: tl.filters.notes }).click();
  const note = panel.locator("li[data-entry=note]").first();
  await note.getByRole("button", { name: tl.note.menu }).click();
  await page.getByRole("menuitem", { name: tl.note.delete }).click();
  const confirm = page.getByRole("dialog", { name: tl.note.deleteTitle });
  await expect(confirm).toBeVisible();
  await confirm.getByRole("button", { name: tl.note.cancel }).click();

  // The bell.
  await page
    .getByRole("banner")
    .getByRole("button", { name: new RegExp(`^${es.shell.notifications.label}`) })
    .click();
  await expect(page.getByRole("heading", { name: es.shell.notifications.title })).toBeVisible();
  await page.keyboard.press("Escape");

  expect(problems).toEqual([]);
});
