// REST API keys end to end (stage 8a, DIRECTRICES 10.3, 2.6): from the MCP keys page to the REST
// tab, a name left empty (wrong input), a key created with the "read only" preset and its
// plaintext shown once, `GET /api/v1/crm/contacts` with it, a write it may not do (403), a request
// without the key (401), then the revoke — after which the API refuses the key. And the docs page
// linked from the tab.
import { expect, test, type APIRequestContext } from "@playwright/test";
import postgres from "postgres";

import es from "../messages/es.json";
import crmEs from "../modules/crm/i18n/es.json";

import { closeHelpers, demoUser, signIn } from "./helpers/auth";
import { requireEnv } from "./helpers/env";
import { runTag } from "./helpers/users";

const k = es.keys;
const manager = demoUser("manager");
const tag = runTag();

test.afterAll(async () => {
  const sql = postgres(requireEnv("DATABASE_URL"), { prepare: false, max: 1, onnotice: () => {} });
  // Keys are never deleted by people (revoked instead); this run's test keys go.
  await sql`delete from app.core_access_keys where name like ${`%${tag}%`}`;
  await sql.end({ timeout: 5 });
  await closeHelpers();
});

/** `GET /api/v1/crm/contacts` with a bearer key (none: no Authorization header at all). */
function contacts(request: APIRequestContext, key?: string) {
  return request.get("/api/v1/crm/contacts?per_page=5", {
    headers: key ? { authorization: `Bearer ${key}` } : {},
  });
}

test("create a REST key, call the API with it, revoke it", async ({ page, playwright }) => {
  test.setTimeout(120_000);
  await signIn(page, manager);
  await page.goto("/settings/access-keys?type=mcp");
  await page
    .getByRole("navigation", { name: k.types.label })
    .getByRole("link", { name: k.types.rest })
    .click();
  await expect(page).toHaveURL(/\/settings\/access-keys\?type=rest$/);
  await expect(page.getByRole("heading", { level: 1, name: k.rest.title })).toBeVisible();
  await expect(page.getByText(/\/api\/v1$/)).toBeVisible();

  // Wrong input: no name.
  await page.getByRole("button", { name: k.new }).click();
  const dialog = page.getByRole("dialog", { name: k.rest.createTitle });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: k.create.submit }).click();
  await expect(dialog.getByText(k.create.nameRequired)).toBeVisible();

  const name = `Tienda ${tag}`;
  await dialog.getByRole("textbox", { name: k.create.name }).fill(name);
  await expect(
    dialog.getByRole("combobox", {
      name: k.create.levelLabel.replace("{model}", crmEs.contact.plural),
    }),
  ).toHaveText(k.create.levels.read);
  await dialog.getByRole("button", { name: k.create.submit }).click();

  const shown = page.getByRole("dialog", { name: k.created.title });
  await expect(shown).toBeVisible();
  const plaintext = await shown.getByRole("textbox", { name: k.created.label }).inputValue();
  expect(plaintext).toMatch(/^wd_rest_[0-9A-Za-z]{8}_[0-9A-Za-z]{43}$/);
  await shown.getByRole("button", { name: k.created.done }).click();

  // A clean request context: the page's session cookies must not be what makes it work.
  const api = await playwright.request.newContext({ baseURL: new URL(page.url()).origin });
  try {
    const listed = await contacts(api, plaintext);
    expect(listed.status()).toBe(200);
    const body = (await listed.json()) as { data: { id: string; name: string }[]; meta: object };
    expect(body.data.length).toBeGreaterThan(0);
    expect(body.meta).toMatchObject({ page: 1, per_page: 5 });
    expect(listed.headers()["ratelimit-limit"]).toBeDefined();

    // Read only: a create is refused with the error format.
    const write = await api.post("/api/v1/crm/contacts", {
      headers: { authorization: `Bearer ${plaintext}` },
      data: { kind: "person", name: `No ${tag}` },
    });
    expect(write.status()).toBe(403);
    expect(await write.json()).toMatchObject({ error: { code: "forbidden" } });

    // No key: 401, even for the signed-in browser's own request (cookies are not a credential).
    expect((await contacts(api)).status()).toBe(401);
    expect((await contacts(page.request)).status()).toBe(401);

    // Shown once: the list has only the prefix; revoke it.
    const row = page.getByRole("listitem").filter({ hasText: name });
    await expect(row.getByText(k.status.active)).toBeVisible();
    await row.getByRole("button", { name: k.revokeLabel.replace("{name}", name) }).click();
    const confirm = page.getByRole("dialog", { name: k.revokeTitle.replace("{name}", name) });
    await confirm.getByRole("button", { name: k.revokeConfirm }).click();
    await expect(row.getByText(k.status.revoked)).toBeVisible();
    const refused = await contacts(api, plaintext);
    expect(refused.status()).toBe(401);
    expect(await refused.json()).toMatchObject({ error: { code: "unauthorized" } });
  } finally {
    await api.dispose();
  }

  // The documentation, linked from the tab.
  await page.getByRole("link", { name: k.rest.docs }).click();
  await expect(page).toHaveURL(/\/api\/docs$/);
  await expect(page.getByRole("heading", { level: 1, name: es.restDocs.title })).toBeVisible();
  await expect(page.getByText("/api/v1/crm/contacts").first()).toBeVisible();
});
