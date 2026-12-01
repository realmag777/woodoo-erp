// No CSP violation, console error or failed request on the crm pages (DIRECTRICES 14.7,
// docs/design.md 4.2): the `prod` project runs this against a production build, where styles need
// the nonce. It opens the contacts list with its filters, a contact's card with its tabs, the new
// deal form with a select and the date-time picker of a new activity, and saves one contact (the
// "Created" toast with "Undo", then the undo preview). The contact carries this run's tag and is
// removed afterwards.
import { expect, test, type Page } from "@playwright/test";

import es from "../messages/es.json";
import crmEs from "../modules/crm/i18n/es.json";

import { closeHelpers, demoUser, field, signIn } from "./helpers/auth";
import { closeCrmDb, dealState, removeCrmRows, seedDeals, seeded } from "./helpers/crm";
import { runTag } from "./helpers/users";

const v = es.views;
const tag = runTag();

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

test.afterAll(async () => {
  await removeCrmRows(tag);
  await closeCrmDb();
  await closeHelpers();
});

test("the crm pages raise no CSP violation and no console error", async ({ page }) => {
  test.setTimeout(180_000);
  const problems = await watch(page);
  await signIn(page, demoUser("sales"));

  // The list and its filters.
  await page.goto("/crm/contacts");
  await expect(page.getByRole("heading", { level: 1, name: crmEs.contact.plural })).toBeVisible();
  await page
    .getByRole("button", { name: new RegExp(`^${v.filters.button}`) })
    .first()
    .click();
  const filters = page.getByRole("dialog", { name: v.filters.title });
  await expect(filters).toBeVisible();
  await page.keyboard.press("Escape");

  // A card and its tabs.
  await page.goto(`/crm/contacts/${seeded.company}?tab=deals`);
  await expect(page.getByRole("heading", { level: 2, name: crmEs.tabs.deals })).toBeVisible();
  await page
    .getByRole("navigation", { name: v.record.tabs })
    .getByRole("link", { name: crmEs.tabs.activities })
    .click();
  await expect(page.getByRole("heading", { level: 2, name: crmEs.tabs.activities })).toBeVisible();

  // A select of the new deal form, the date-time picker of a new activity.
  await page.goto("/crm/deals/new");
  await page.getByRole("combobox", { name: new RegExp(`^${crmEs.deal.fields.stage}`) }).click();
  await page.getByRole("option", { name: "Propuesta", exact: true }).click();
  await page.goto("/crm/activities/new");
  await page
    .getByRole("button", {
      name: v.datePicker.open.replace("{field}", crmEs.activity.fields.due_at),
    })
    .click();
  await expect(page.getByRole("grid")).toBeVisible();
  await page.keyboard.press("Escape");

  // A contact created: the "Created" toast, its "Undo" and the preview.
  await page.goto("/crm/contacts/new");
  await page.getByRole("combobox", { name: new RegExp(`^${crmEs.contact.fields.kind}`) }).click();
  await page.getByRole("option", { name: crmEs.contact.kinds.company, exact: true }).click();
  await field(page, crmEs.contact.fields.name).fill(`${tag} CSP S.L.`);
  await page.getByRole("button", { name: v.form.save }).click();
  const toast = page.getByRole("dialog").filter({ hasText: v.form.created });
  await expect(toast).toBeVisible({ timeout: 15_000 });
  await toast.getByRole("button", { name: v.form.undo }).click();
  const undo = page.getByRole("dialog", { name: v.undo.title });
  await expect(undo).toBeVisible();
  // Undoing a creation only removes it: no "overwrites later changes" warning (round 2).
  await expect(undo.getByText(v.undo.overwriteWarning)).toHaveCount(0);
  await undo.getByRole("button", { name: v.undo.cancel }).click();

  // The pipeline: a card dragged to the next column (dnd-kit's style attributes and live region),
  // its toast; My activities; the dashboard with the CRM widgets.
  const [dealId] = (await seedDeals([`${tag} CSP tablero`], "Nuevo")) as [string];
  await page.goto("/crm/pipeline");
  const from = page.locator(`li[data-card="${tag} CSP tablero"]`);
  const target = page.locator('section[data-stage="Calificado"]');
  await expect(from).toBeVisible();
  await expect(target).toBeVisible();
  // The card may sort below the fold (no close date): bring it into view, then drop it at the
  // target column, at the card's own height.
  await from.scrollIntoViewIfNeeded();
  const start = await from.boundingBox();
  const end = await target.boundingBox();
  if (!start || !end) throw new Error("no boxes");
  const y = start.y + start.height / 2;
  await page.mouse.move(start.x + start.width / 2, y);
  await page.mouse.down();
  for (let step = 1; step <= 10; step++) {
    await page.mouse.move(start.x + ((end.x + end.width / 2 - start.x) * step) / 10, y);
  }
  await page.mouse.up();
  await expect.poll(async () => (await dealState(dealId))?.stage).toBe("Calificado");
  await page.goto("/crm/activities/mine");
  await expect(page.getByRole("heading", { level: 1, name: crmEs.mine.title })).toBeVisible();
  await page.goto("/");
  await expect(
    page.getByRole("heading", { level: 2, name: crmEs.widgets.openDeals.title }),
  ).toBeVisible();

  expect(problems).toEqual([]);
});
