// The pipeline board, My activities and the dashboard widgets (brief 3 criterion 3, the 3b part;
// docs/design.md 11.5, 11.6, 13.3, 13.4, 13.6): as the salesperson, drag a deal to Propuesta, move
// it with the keyboard's "Move to…" menu to Ganado, take the move back with the toast's Undo
// (preview, applied), and lift a card with the keyboard (Space, →, Space); moving another deal to
// Perdido asks for the lost reason, refusing an empty one; column totals in the locale. My
// activities shows only the person's own, grouped, and "Done" marks one done (undoable). The
// dashboard shows the CRM widgets to readers of deals and activities, none to the warehouse. Desktop
// and 360 px, light and dark. Deals and activities carry this run's tag and are removed afterwards.
import { expect, test, type Page } from "@playwright/test";

import es from "../messages/es.json";
import crmEs from "../modules/crm/i18n/es.json";

import { closeHelpers, demoUser, signIn } from "./helpers/auth";
import {
  activityIsDone,
  closeCrmDb,
  dealState,
  removeCrmRows,
  seedActivity,
  seedDeals,
} from "./helpers/crm";
import { runTag } from "./helpers/users";

const p = crmEs.pipeline;
const v = es.views;
const tag = runTag();
const sales = demoUser("sales");

const isMobile = (page: Page) => (page.viewportSize()?.width ?? 1280) < 768;
const column = (page: Page, stage: string) => page.locator(`section[data-stage="${stage}"]`);
const card = (page: Page, title: string) => page.locator(`li[data-card="${title}"]`);
const fill = (text: string, values: Record<string, string>) =>
  Object.entries(values).reduce((out, [name, value]) => out.replace(`{${name}}`, value), text);
/** The "one" branch of an ICU plural, with the count. */
const one = (icu: string) => (/one \{([^}]*)\}/.exec(icu)?.[1] ?? "").replace("#", "1");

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

/** "Move to…" of a card's menu, by keyboard: the menu button, Enter, the stage, Enter. */
async function moveWithMenu(page: Page, title: string, stage: string): Promise<void> {
  const button = page.getByRole("button", { name: fill(p.menu, { title }) });
  await button.focus();
  await page.keyboard.press("Enter");
  const item = page.getByRole("menuitem", { name: stage, exact: true });
  await expect(item).toBeVisible();
  await item.focus();
  await page.keyboard.press("Enter");
}

test.afterAll(async () => {
  await removeCrmRows(tag);
  await closeCrmDb();
  await closeHelpers();
});

test.describe("the pipeline board", () => {
  test.describe.configure({ timeout: 180_000 });

  for (const [index, theme] of (["light", "dark"] as const).entries()) {
    // The light run is tagged: at 360 px the menu's "Move to…" moves the cards (phone project).
    test(`moves deals by drag and by keyboard, with Undo and the lost reason (${theme})${theme === "light" ? " @mobile" : ""}`, async ({
      page,
    }) => {
      const run = `${tag}${index}`;
      const [first, second] = [`${run} Reforma de nave`, `${run} Pintura de fachada`];
      const [firstId, secondId] = (await seedDeals([first, second], "Nuevo", 1_234_50)) as [
        string,
        string,
      ];
      await setTheme(page, theme);
      await signIn(page, sales);
      await page.goto("/crm/pipeline");
      await expect(page.getByRole("heading", { level: 1, name: p.title })).toBeVisible();
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await expect(card(page, first)).toBeVisible();
      await noHorizontalScroll(page);

      if (!isMobile(page)) {
        // Drag with the mouse: Nuevo → Propuesta.
        const from = card(page, first);
        const target = column(page, "Propuesta");
        // The card may sort below the fold (no close date): bring it into view, then drop it at
        // the target column, at the card's own height.
        await from.scrollIntoViewIfNeeded();
        const start = await from.boundingBox();
        const end = await target.boundingBox();
        if (!start || !end) throw new Error("no boxes");
        const y = start.y + start.height / 2;
        await page.mouse.move(start.x + start.width / 2, y);
        await page.mouse.down();
        for (let step = 1; step <= 12; step++) {
          await page.mouse.move(start.x + ((end.x + end.width / 2 - start.x) * step) / 12, y);
        }
        await page.mouse.up();
      } else {
        // At 360 px the columns scroll sideways inside the board: the menu moves the card.
        await moveWithMenu(page, first, "Propuesta");
      }
      await expect(column(page, "Propuesta").locator(`li[data-card="${first}"]`)).toBeVisible();
      await expect(
        page.getByRole("dialog").filter({ hasText: fill(p.moved, { stage: "Propuesta" }) }),
      ).toBeVisible();
      await expect.poll(async () => (await dealState(firstId))?.stage).toBe("Propuesta");
      // The column's total, in the locale (the seeded deals add up too).
      await expect(column(page, "Propuesta").locator("[data-total]")).toHaveText(/\d.*€/);

      // Keyboard "Move to…" Ganado, then the toast's Undo: preview, applied, back in Propuesta.
      await moveWithMenu(page, first, "Ganado");
      const toast = page
        .getByRole("dialog")
        .filter({ hasText: fill(p.moved, { stage: "Ganado" }) });
      await expect(toast).toBeVisible();
      await expect.poll(async () => (await dealState(firstId))?.stage).toBe("Ganado");
      // The focus comes back to the moved card's menu (13.6).
      await expect(
        page.getByRole("button", { name: fill(p.menu, { title: first }) }),
      ).toBeFocused();
      // By keyboard: in development the framework's indicator may cover the toast at 360 px.
      await toast.getByRole("button", { name: v.form.undo }).focus();
      await page.keyboard.press("Enter");
      const undo = page.getByRole("dialog", { name: v.undo.title });
      await expect(undo.getByText(v.undo.overwriteWarning)).toBeVisible();
      await undo.getByRole("button", { name: one(v.undo.apply) }).click();
      await expect.poll(async () => (await dealState(firstId))?.stage).toBe("Propuesta");
      await expect(column(page, "Propuesta").locator(`li[data-card="${first}"]`)).toBeVisible();
      // The closed undo dialog hands the focus to the card's menu, in its column again (13.6).
      await expect(
        page.getByRole("button", { name: fill(p.menu, { title: first }) }),
      ).toBeFocused();

      // Perdido asks for the reason: an empty one is refused, a real one moves the deal.
      await moveWithMenu(page, second, "Perdido");
      const lost = page.getByRole("dialog", { name: fill(p.lost.title, { stage: "Perdido" }) });
      await expect(lost).toBeVisible();
      await lost.getByRole("button", { name: fill(p.lost.confirm, { stage: "Perdido" }) }).click();
      await expect(lost.getByText(p.lost.required)).toBeVisible();
      expect((await dealState(secondId))?.stage).toBe("Nuevo");
      await lost.getByLabel(p.lost.label).fill("Presupuesto fuera de plazo");
      await lost.getByRole("button", { name: fill(p.lost.confirm, { stage: "Perdido" }) }).click();
      await expect(lost).toBeHidden();
      await expect
        .poll(async () => await dealState(secondId))
        .toEqual({
          stage: "Perdido",
          lost_reason: "Presupuesto fuera de plazo",
        });

      if (!isMobile(page)) {
        // The keyboard drag: Space lifts the card's handle, → moves a column, Space drops.
        await page.getByRole("button", { name: fill(p.drag, { title: first }) }).focus();
        await page.keyboard.press("Space");
        // Each step is announced (the live region): wait for it before the next key.
        await expect(
          page.getByText(fill(p.announce.over, { title: first, stage: "Propuesta" })),
        ).toBeAttached();
        await page.keyboard.press("ArrowRight");
        await expect(
          page.getByText(fill(p.announce.over, { title: first, stage: "Ganado" })),
        ).toBeAttached();
        await page.keyboard.press("Space");
        await expect.poll(async () => (await dealState(firstId))?.stage).toBe("Ganado");
      }
      await noHorizontalScroll(page);
    });
  }
});

// Touch drag at 800 px (carried over from 3b: phones move cards through the menu, a tablet drags):
// a long press lifts the card, a finger drag drops it in another column. Real touch events through
// the browser's DevTools protocol (Playwright's touchscreen only taps). Desktop project only.
/**
 * Holds the page's refreshes (GET of the page's server payload, header `rsc`, not a prefetch)
 * for `ms`: what the board shows until then is its own.
 */
async function slowRefreshes(page: Page, ms: number): Promise<void> {
  await page.route("**/crm/pipeline*", async (route) => {
    const request = route.request();
    const headers = request.headers();
    if (request.method() === "GET" && headers.rsc === "1" && !headers["next-router-prefetch"]) {
      await new Promise((resolve) => setTimeout(resolve, ms));
    }
    await route.continue().catch(() => undefined);
  });
}

// After a toast's Undo the card is back in its column with the version the undo answered at once,
// not when the refresh lands: moving it again right away is not refused as "changed meanwhile",
// and a keyboard drag starts from the column the card is really in (design.md 13.3).
test.describe("the pipeline board after an undo, before the refresh", () => {
  test.describe.configure({ timeout: 180_000 });

  test("moves the card again at once, by the menu and by a keyboard drag", async ({ page }) => {
    const title = `${tag} Reforma de oficinas`;
    const [dealId] = (await seedDeals([title], "Nuevo")) as [string];
    await signIn(page, sales);
    await page.goto("/crm/pipeline");
    await expect(card(page, title)).toBeVisible();
    await slowRefreshes(page, 5_000);

    const undoLast = async (stage: string) => {
      const toast = page.getByRole("dialog").filter({ hasText: fill(p.moved, { stage }) });
      await expect(toast).toBeVisible();
      await toast.getByRole("button", { name: v.form.undo }).focus();
      await page.keyboard.press("Enter");
      const undo = page.getByRole("dialog", { name: v.undo.title });
      await undo.getByRole("button", { name: one(v.undo.apply) }).click();
      await expect(undo).toBeHidden();
      await expect(page.getByRole("button", { name: fill(p.menu, { title }) })).toBeFocused();
    };

    // Menu: Ganado, Undo, then Propuesta right away.
    await moveWithMenu(page, title, "Ganado");
    await expect.poll(async () => (await dealState(dealId))?.stage).toBe("Ganado");
    await undoLast("Ganado");
    await expect(column(page, "Nuevo").locator(`li[data-card="${title}"]`)).toBeVisible();
    await expect.poll(async () => (await dealState(dealId))?.stage).toBe("Nuevo");
    await moveWithMenu(page, title, "Propuesta");
    await expect.poll(async () => (await dealState(dealId))?.stage).toBe("Propuesta");
    await expect(page.getByText(es.errors.records.stale)).toHaveCount(0);
    // The focus is on the moved card's menu (13.6).
    await expect(page.getByRole("button", { name: fill(p.menu, { title }) })).toBeFocused();

    if (!isMobile(page)) {
      // Keyboard drag right after an Undo: from the column the card is really in.
      await undoLast("Propuesta");
      await expect(column(page, "Nuevo").locator(`li[data-card="${title}"]`)).toBeVisible();
      await page.getByRole("button", { name: fill(p.drag, { title }) }).focus();
      await page.keyboard.press("Space");
      await expect(page.getByText(fill(p.announce.over, { title, stage: "Nuevo" }))).toBeAttached();
      await page.keyboard.press("ArrowRight");
      await expect(
        page.getByText(fill(p.announce.over, { title, stage: "Calificado" })),
      ).toBeAttached();
      await page.keyboard.press("Space");
      await expect.poll(async () => (await dealState(dealId))?.stage).toBe("Calificado");
      await expect(page.getByText(es.errors.records.stale)).toHaveCount(0);
      await expect(
        page.getByRole("dialog", { name: fill(p.lost.title, { stage: "Perdido" }) }),
      ).toHaveCount(0);
    }
    await page.unrouteAll({ behavior: "ignoreErrors" });
  });
});

test.describe("the pipeline board on a touch screen", () => {
  test.use({ viewport: { width: 800, height: 1024 }, hasTouch: true });

  test("moves a deal with a long press and a drag", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "one 800 px touch run is enough");
    test.setTimeout(120_000);
    const title = `${tag} Toldo del almacén`;
    const [dealId] = (await seedDeals([title], "Nuevo")) as [string];
    await signIn(page, sales);
    await page.goto("/crm/pipeline");
    const from = card(page, title);
    const target = column(page, "Calificado");
    await expect(from).toBeVisible();
    await from.scrollIntoViewIfNeeded();
    const start = await from.boundingBox();
    const end = await target.boundingBox();
    if (!start || !end) throw new Error("no boxes");
    const client = await page.context().newCDPSession(page);
    const touch = (type: "touchStart" | "touchMove" | "touchEnd", x: number, y: number) =>
      client.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: type === "touchEnd" ? [] : [{ x: Math.round(x), y: Math.round(y) }],
      });
    const [x0, y0] = [start.x + start.width / 2, start.y + start.height / 2];
    const [x1, y1] = [end.x + end.width / 2, end.y + 80];
    await touch("touchStart", x0, y0);
    // Longer than the sensor's delay (250 ms): the press lifts the card instead of scrolling.
    await page.waitForTimeout(450);
    for (let step = 1; step <= 15; step++) {
      await touch("touchMove", x0 + ((x1 - x0) * step) / 15, y0 + ((y1 - y0) * step) / 15);
    }
    await touch("touchEnd", x1, y1);
    await expect.poll(async () => (await dealState(dealId))?.stage).toBe("Calificado");
    await expect(target.locator(`li[data-card="${title}"]`)).toBeVisible();
  });
});

test.describe("my activities and the widgets", () => {
  test.describe.configure({ timeout: 120_000 });

  test("shows only the person's own activities, grouped, and marks one done", async ({ page }) => {
    const mine = `${tag} Llamar para cerrar la oferta`;
    const theirs = `${tag} Tarea del gerente`;
    const mineId = await seedActivity(mine, sales.email, new Date(Date.now() - 3_600_000));
    await seedActivity(theirs, demoUser("manager").email, new Date(Date.now() - 3_600_000));
    await signIn(page, sales);
    await page.goto("/crm/activities/mine");
    await expect(page.getByRole("heading", { level: 1, name: crmEs.mine.title })).toBeVisible();
    const overdue = page.locator("section[data-group=overdue]");
    await expect(overdue.getByRole("link", { name: mine })).toBeVisible();
    await expect(page.getByRole("link", { name: theirs })).toHaveCount(0);
    await noHorizontalScroll(page);

    await overdue
      .getByRole("button", { name: fill(crmEs.mine.markDoneOf, { title: mine }) })
      .click();
    const toast = page.getByRole("dialog").filter({
      hasText: fill(crmEs.mine.doneToast, { title: mine }),
    });
    await expect(toast).toBeVisible();
    await expect(
      page.locator("section[data-group=done]").getByRole("link", { name: mine }),
    ).toBeVisible();
    expect(await activityIsDone(mineId)).toBe(true);
    // Undo from the toast: back among the overdue ones.
    // By keyboard: in development the framework's indicator may cover the toast at 360 px.
    await toast.getByRole("button", { name: v.form.undo }).focus();
    await page.keyboard.press("Enter");
    const undo = page.getByRole("dialog", { name: v.undo.title });
    await undo.getByRole("button", { name: one(v.undo.apply) }).click();
    await expect.poll(async () => activityIsDone(mineId)).toBe(false);
    await expect(overdue.getByRole("link", { name: mine })).toBeVisible();
  });

  test("the dashboard shows the CRM widgets to readers, none to the warehouse", async ({
    page,
  }) => {
    await signIn(page, sales);
    await expect(
      page.getByRole("heading", { level: 2, name: crmEs.widgets.openDeals.title }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { level: 2, name: crmEs.widgets.myOverdue.title }),
    ).toBeVisible();
    await noHorizontalScroll(page);
    await page.context().clearCookies();
    await signIn(page, demoUser("warehouse"));
    // The warehouse person reads no deals or activities: only the inventory's widget (stage 4a).
    await expect(page.getByTestId("widget-low-stock")).toBeVisible();
    await expect(
      page.getByRole("heading", { level: 2, name: crmEs.widgets.myOverdue.title }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("heading", { level: 2, name: crmEs.widgets.openDeals.title }),
    ).toHaveCount(0);
  });
});
