// Custom fields without code (stage 2.5, DIRECTRICES 11.2): the proof that a field added in
// Settings appears everywhere the model appears — form (and saves), list column, filter, CSV
// export, record view, JSON Schema — disappears everywhere when archived while its values stay,
// and comes back with them when restored. Plus wrong input with localized errors, markup in a
// label rendered as text, a CSV value starting with "=" escaped, the admin's hard delete with
// the typed value count and its undo, and the permission-denied state. Desktop and 360 px,
// Spanish. Each run names its fields with its own tag, so parallel projects never collide.
import { readFile } from "node:fs/promises";

import { expect, test, type Page } from "@playwright/test";

import es from "../messages/es.json";

import { closeHelpers, demoUser, field, signIn } from "./helpers/auth";
import { removeStaleRuns } from "./helpers/cleanup";
import { csvRows } from "./helpers/csv";
import {
  closeCustomFieldsDb,
  definitionOf,
  profileCustomValue,
  removeDefinitions,
} from "./helpers/custom-fields";
import {
  closeUsersDb,
  deleteSeededUsers,
  runTag,
  seedUsers,
  type SeededUser,
} from "./helpers/users";

const c = es.customFields;
const v = es.views;
const xss = "<img src=x onerror=alert(1)>";

const isMobile = (page: Page) => (page.viewportSize()?.width ?? 1280) < 768;

async function noHorizontalScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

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

const fill = (text: string, values: Record<string, string | number>) =>
  Object.entries(values).reduce(
    (out, [name, value]) => out.replace(`{${name}}`, String(value)),
    text,
  );

let tag: string;
let seeded: SeededUser[] = [];
const keys: string[] = [];

test.beforeAll(async () => {
  await removeStaleRuns();
  tag = runTag();
  seeded = await seedUsers(tag, [
    { name: `${tag} Ana`, role: "readonly" },
    { name: `${tag} Bruno`, role: "readonly" },
    { name: `${tag} Carla`, role: "readonly" },
  ]);
});

test.afterAll(async () => {
  await removeDefinitions(keys);
  await deleteSeededUsers(seeded);
  await closeCustomFieldsDb();
  await closeUsersDb();
  await closeHelpers();
});

/** Adds a field on core.user through the dialog and confirms the preview. */
async function addField(
  page: Page,
  options: {
    label: string;
    key?: string;
    type?: string;
    choices?: readonly [string, string][];
    showInList?: boolean;
    searchable?: boolean;
  },
): Promise<string> {
  await page.getByRole("button", { name: c.add }).click();
  const dialog = page.getByRole("dialog", { name: c.form.createTitle });
  await expect(dialog).toBeVisible();
  await field(page, fill(c.form.label, { language: "Español" })).fill(options.label);
  const key = field(page, es.customFields.key);
  if (options.key) await key.fill(options.key);
  const chosenKey = await key.inputValue();
  if (options.type) {
    await dialog.getByRole("combobox", { name: c.form.type }).click();
    await page.getByRole("option", { name: options.type, exact: true }).click();
  }
  for (const [index, [value, text]] of (options.choices ?? []).entries()) {
    if (index > 0) await dialog.getByRole("button", { name: c.form.addOption }).click();
    await field(page, fill(c.form.optionValue, { number: index + 1 })).fill(value);
    await field(page, fill(c.form.optionLabel, { number: index + 1, language: "Español" })).fill(
      text,
    );
  }
  if (options.showInList) await dialog.getByRole("switch", { name: c.form.showInList }).click();
  if (options.searchable) await dialog.getByRole("switch", { name: c.form.searchable }).click();
  await noHorizontalScroll(page);
  await dialog.getByRole("button", { name: c.form.review }).click();
  const review = page.getByRole("dialog", { name: c.review.title });
  await expect(review.getByText(options.label).first()).toBeVisible();
  await review.getByRole("button", { name: /Aplicar a 1 registro/ }).click();
  await expect(review).toBeHidden();
  await expect(page.getByRole("dialog").filter({ hasText: c.done.create })).toBeVisible();
  keys.push(chosenKey);
  return chosenKey;
}

/**
 * With a toast visible and the page scrolled to its end, the buttons of the last field row are
 * clear of the toast (below 768 px the toast sits at the bottom centre, design.md 13.4).
 */
async function expectClearOfToast(page: Page, toastText: string) {
  const toast = page.getByRole("dialog").filter({ hasText: toastText });
  await expect(toast).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const box = await toast.boundingBox();
  const buttons = page.locator("section ul li").last().getByRole("button");
  expect(await buttons.count()).toBeGreaterThan(0);
  for (const button of await buttons.all()) {
    const own = await button.boundingBox();
    if (!box || !own) throw new Error("no layout box");
    const overlaps =
      own.x < box.x + box.width &&
      box.x < own.x + own.width &&
      own.y < box.y + box.height &&
      box.y < own.y + own.height;
    expect(overlaps, (await button.getAttribute("aria-label")) ?? "button").toBe(false);
  }
}

/** Runs a row action of a field and confirms its preview. */
async function rowAction(page: Page, action: string, label: string, done: string) {
  await page.getByRole("button", { name: fill(action, { field: label }) }).click();
  const review = page.getByRole("dialog", { name: c.review.title });
  await review.getByRole("button", { name: /Aplicar a 1 registro/ }).click();
  await expect(review).toBeHidden();
  await expect(page.getByRole("dialog").filter({ hasText: done })).toBeVisible();
}

async function openUser(page: Page, user: SeededUser) {
  await page.goto(`/settings/users?q=${encodeURIComponent(user.displayName)}`);
  await rowsOf(page).first().getByRole("link").first().click();
  await expect(page.getByRole("heading", { level: 1, name: user.displayName })).toBeVisible();
}

async function csvOf(page: Page, query: string): Promise<string> {
  await page.goto(`/settings/users?q=${encodeURIComponent(query)}`);
  const download = page.waitForEvent("download");
  await page.getByRole("link", { name: v.list.export }).click();
  return readFile(await (await download).path(), "utf8");
}

test.describe("as the admin", () => {
  test.describe.configure({ timeout: 120_000 });
  test.beforeEach(async ({ page }) => {
    page.on("dialog", (dialog) => {
      throw new Error(`unexpected dialog: ${dialog.message()}`);
    });
    await signIn(page, demoUser("admin"));
  });

  test("a new field appears in form, list, filter, CSV, record and JSON Schema; archive hides it and keeps the value", async ({
    page,
  }) => {
    const label = `Talla ${tag}`;
    const [ana] = seeded as [SeededUser];
    await page.goto("/settings/custom-fields");
    await expect(page.getByRole("heading", { level: 1, name: c.title })).toBeVisible();
    await noHorizontalScroll(page);
    const key = await addField(page, {
      label,
      type: c.types.choice,
      choices: [
        ["s", "S"],
        ["m", "M"],
        ["l", "L"],
        ["xl", "XL"],
      ],
      showInList: true,
      searchable: true,
    });
    expect(key).toBe(`talla_${tag}`);
    await expect(page.getByText(label, { exact: true })).toBeVisible();

    // Form: the field is there and saves through the record service.
    await openUser(page, ana);
    await expect(page.getByRole("group", { name: v.form.customSection })).toBeVisible();
    await page.getByRole("combobox", { name: new RegExp(`^${label}`) }).click();
    await page.getByRole("option", { name: "M", exact: true }).click();
    await page.getByRole("button", { name: v.form.save }).click();
    await expect(page.getByRole("dialog").filter({ hasText: v.form.saved })).toBeVisible();
    await expect.poll(() => profileCustomValue(ana.id, key)).toBe("m");
    await noHorizontalScroll(page);

    // Record view after a reload shows the stored value.
    await page.reload();
    await expect(page.getByRole("combobox", { name: new RegExp(`^${label}`) })).toContainText("M");

    // List column (header on desktop, the card's text below 768 px).
    await page.goto(`/settings/users?q=${tag}`);
    if (isMobile(page)) {
      await expect(rowsOf(page).filter({ hasText: ana.displayName })).toContainText("M");
    } else {
      await expect(page.getByRole("columnheader", { name: label })).toBeVisible();
      await expect(rowsOf(page).filter({ hasText: ana.displayName })).toContainText("M");
    }

    // Filter: the field is offered, applied through the URL, one result.
    await page.getByRole("button", { name: v.filters.button, exact: true }).click();
    const filters = page.getByRole("dialog");
    await filters.getByRole("group", { name: label }).getByRole("checkbox", { name: "M" }).check();
    await filters.getByRole("button", { name: v.filters.apply }).click();
    await expect(page).toHaveURL(new RegExp(`f%5B${key}%5D%5Bin%5D=m|f\\[${key}\\]\\[in\\]=m`));
    await expect(rowsOf(page)).toHaveCount(1);
    await expect(rowsOf(page).first()).toContainText(ana.displayName);

    // CSV export: a column after the built-in ones, with the option's label.
    const { header, rows } = csvRows(await csvOf(page, tag));
    // Fields of the other project's run may follow it: find the column by its label.
    expect(header.indexOf(label)).toBeGreaterThanOrEqual(
      Object.keys(es.models.core_user.fields).length,
    );
    const anaRow = rows.find(
      (row) => row[es.models.core_user.fields.display_name] === ana.displayName,
    );
    expect(anaRow?.[label]).toBe("M");

    // JSON Schema (OpenAPI and MCP build on it): the field with its choices.
    const schema = await (
      await page.request.get("/api/models/core.user/schema?mode=create")
    ).json();
    expect(schema.properties[key]).toMatchObject({ enum: ["s", "m", "l", "xl"], title: label });

    // Archive: gone from every surface; the value stays in the record.
    await page.goto("/settings/custom-fields");
    await rowAction(page, c.actions.archive, label, c.done.archive);
    await expect(
      page.getByRole("region", { name: c.archivedTitle }).getByText(label, { exact: true }),
    ).toBeVisible();
    await expectClearOfToast(page, c.done.archive);
    await openUser(page, ana);
    await expect(page.getByRole("combobox", { name: new RegExp(`^${label}`) })).toHaveCount(0);
    await page.goto(`/settings/users?q=${tag}`);
    await expect(page.getByRole("columnheader", { name: label })).toHaveCount(0);
    expect(await csvOf(page, tag)).not.toContain(label);
    const hidden = await (await page.request.get("/api/models/core.user/schema")).json();
    expect(hidden.properties).not.toHaveProperty(key);
    expect(await profileCustomValue(ana.id, key)).toBe("m");

    // Restore: back everywhere, with the value.
    await page.goto("/settings/custom-fields");
    await rowAction(page, c.actions.restore, label, c.done.restore);
    await openUser(page, ana);
    await expect(page.getByRole("combobox", { name: new RegExp(`^${label}`) })).toContainText("M");
  });

  test("shows localized errors for a duplicate key and an empty Spanish label", async ({
    page,
  }) => {
    await page.goto("/settings/custom-fields");
    const key = await addField(page, { label: `Código ${tag}` });
    await page.getByRole("button", { name: c.add }).click();
    const dialog = page.getByRole("dialog", { name: c.form.createTitle });
    await field(page, fill(c.form.label, { language: "Español" })).fill(`Otro ${tag}`);
    await field(page, c.key).fill(key);
    await dialog.getByRole("button", { name: c.form.review }).click();
    await expect(dialog.getByText(c.errors.keyTaken)).toBeVisible();
    await expect(field(page, c.key)).toHaveAttribute("aria-invalid", "true");
    await expect(field(page, c.key)).toBeFocused();

    await field(page, fill(c.form.label, { language: "Español" })).fill("");
    await field(page, fill(c.form.label, { language: "English" })).fill("Only English");
    await field(page, c.key).fill(`sin_es_${tag}`);
    await dialog.getByRole("button", { name: c.form.review }).click();
    await expect(dialog.getByText(c.errors.labelRequired)).toBeVisible();
    await expect(field(page, fill(c.form.label, { language: "Español" }))).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(await definitionOf(`sin_es_${tag}`)).toBeUndefined();
    await noHorizontalScroll(page);
  });

  test("renders markup in a label as text and escapes a CSV value starting with =", async ({
    page,
  }) => {
    const label = `${xss} ${tag}`;
    const [, bruno] = seeded as [SeededUser, SeededUser];
    await page.goto("/settings/custom-fields");
    const key = await addField(page, { label, key: `marca_${tag}`, showInList: true });
    await expect(page.getByText(label, { exact: true })).toBeVisible();
    expect(await page.locator("img[src='x']").count()).toBe(0);

    await openUser(page, bruno);
    await field(page, label).fill("=1+1");
    await page.getByRole("button", { name: v.form.save }).click();
    await expect(page.getByRole("dialog").filter({ hasText: v.form.saved })).toBeVisible();
    await expect.poll(() => profileCustomValue(bruno.id, key)).toBe("=1+1");
    expect(await page.locator("img[src='x']").count()).toBe(0);

    const csv = await csvOf(page, tag);
    const exported = csvRows(csv);
    const brunoRow = exported.rows.find(
      (row) => row[es.models.core_user.fields.display_name] === bruno.displayName,
    );
    // Escaped with a leading apostrophe (DIRECTRICES 14.2), never a bare formula.
    expect(brunoRow?.[label]).toBe("'=1+1");
    expect(exported.rows.flatMap((row) => Object.values(row))).not.toContain("=1+1");
    // The header is user text too.
    expect(exported.header).toContain(label);
    await expect(page.getByText(label).first()).toBeAttached();
    expect(await page.locator("img[src='x']").count()).toBe(0);
  });

  test("hard-deletes an archived field after typing the value count, and undoes it", async ({
    page,
  }) => {
    const label = `Borrar ${tag}`;
    const [, , carla] = seeded as [SeededUser, SeededUser, SeededUser];
    await page.goto("/settings/custom-fields");
    const key = await addField(page, { label });
    await openUser(page, carla);
    await field(page, label).fill("valor");
    await page.getByRole("button", { name: v.form.save }).click();
    await expect.poll(() => profileCustomValue(carla.id, key)).toBe("valor");

    await page.goto("/settings/custom-fields");
    await rowAction(page, c.actions.archive, label, c.done.archive);
    await page.getByRole("button", { name: fill(c.actions.delete, { field: label }) }).click();
    const confirm = page.getByRole("dialog", {
      name: fill(c.review.deleteTitle, { field: label }),
    });
    const button = confirm.getByRole("button", { name: /Eliminar el campo y 1 valor/ });
    await expect(button).toBeDisabled();
    await field(page, fill(c.review.typeCount, { count: 1 })).fill("1");
    await button.click();
    const toast = page.getByRole("dialog").filter({ hasText: c.done.delete });
    await expect(toast).toBeVisible();
    await expect.poll(() => profileCustomValue(carla.id, key)).toBeUndefined();
    expect(await definitionOf(key)).toMatchObject({ deleted: true });

    // Undo from the toast: definition and value come back (the field stays archived).
    await toast.getByRole("button", { name: c.undo }).click();
    const undo = page.getByRole("dialog", { name: v.undo.title });
    await expect(undo.getByText(v.undo.overwriteWarning)).toBeVisible();
    await undo.getByRole("button", { name: /Deshacer en 2 registros/ }).click();
    await expect(undo).toBeHidden();
    await expect.poll(() => profileCustomValue(carla.id, key)).toBe("valor");
    expect(await definitionOf(key)).toMatchObject({ deleted: false, archived: true });
  });
});

test.describe("dark mode", () => {
  test.use({ colorScheme: "dark" });

  test("renders the custom fields page in the dark theme", async ({ page }) => {
    await signIn(page, demoUser("admin"));
    await page.goto("/settings/custom-fields");
    await expect(page.getByRole("button", { name: c.add })).toBeVisible();
    const background = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    expect(background).not.toMatch(/oklch\(0\.9|rgb\(249/);
    await noHorizontalScroll(page);
  });
});

test.describe("as a sales user (no custom_fields capability)", () => {
  test("gets the permission-denied state", async ({ page }) => {
    await signIn(page, demoUser("sales"));
    await page.goto("/settings/custom-fields");
    await expect(page.getByRole("heading", { name: v.denied.title })).toBeVisible();
    await expect(page.getByRole("button", { name: c.add })).toHaveCount(0);
  });
});
