// MCP access keys end to end (stage 7a, DIRECTRICES 2.6, 6.1): from the user menu to the keys
// page, a name left empty (wrong input), a key created with the "read only" preset and its
// plaintext shown once, the key working against /api/mcp, a reload that shows only its prefix,
// then the revoke with its confirmation — after which the endpoint refuses the key.
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import postgres from "postgres";

import es from "../messages/es.json";
import crmEs from "../modules/crm/i18n/es.json";

import { closeHelpers, demoUser, signIn, userMenuButton } from "./helpers/auth";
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

/** A JSON-RPC tools/list call to the MCP endpoint with a bearer key. */
function listTools(request: APIRequestContext, key: string) {
  return request.post("/api/mcp", {
    headers: {
      authorization: `Bearer ${key}`,
      accept: "application/json, text/event-stream",
      "content-type": "application/json",
    },
    data: { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} },
  });
}

async function openKeysFromMenu(page: Page): Promise<void> {
  await userMenuButton(page).click();
  await page.getByRole("menuitem", { name: es.shell.user.accessKeys }).click();
  await expect(page).toHaveURL(/\/settings\/access-keys\?type=mcp$/);
  await expect(page.getByRole("heading", { level: 1, name: k.title })).toBeVisible();
}

test("create a key, see it once, use it, revoke it", async ({ page }) => {
  test.setTimeout(120_000);
  await signIn(page, manager);
  await openKeysFromMenu(page);
  await expect(page.getByText(/\/api\/mcp$/)).toBeVisible();

  // Wrong input: no name.
  await page.getByRole("button", { name: k.new }).click();
  const dialog = page.getByRole("dialog", { name: k.create.title });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: k.create.submit }).click();
  await expect(dialog.getByText(k.create.nameRequired)).toBeVisible();
  await expect(dialog.getByRole("textbox", { name: k.create.name })).toBeFocused();

  const name = `Claude ${tag}`;
  await dialog.getByRole("textbox", { name: k.create.name }).fill(name);
  // The read-only preset: contacts at "Leer", nothing more.
  await expect(
    dialog.getByRole("combobox", {
      name: k.create.levelLabel.replace("{model}", crmEs.contact.plural),
    }),
  ).toHaveText(k.create.levels.read);
  await dialog.getByRole("button", { name: k.create.submit }).click();

  const shown = page.getByRole("dialog", { name: k.created.title });
  await expect(shown).toBeVisible();
  const plaintext = await shown.getByRole("textbox", { name: k.created.label }).inputValue();
  expect(plaintext).toMatch(/^wd_mcp_[0-9A-Za-z]{8}_[0-9A-Za-z]{43}$/);
  await shown.getByRole("button", { name: k.created.done }).click();
  await expect(shown).toBeHidden();

  // The key works: read tools of the models it may read, no write tools.
  const working = await listTools(page.request, plaintext);
  expect(working.status()).toBe(200);
  const tools = ((await working.json()) as { result: { tools: { name: string }[] } }).result.tools;
  const names = tools.map((tool) => tool.name);
  expect(names).toContain("crm_contact_list");
  expect(names).not.toContain("crm_contact_create");

  // Shown once: after a reload only the prefix is listed.
  await page.reload();
  const row = page.getByRole("listitem").filter({ hasText: name });
  await expect(row).toBeVisible();
  const prefix = plaintext.split("_").slice(0, 3).join("_");
  await expect(row.getByText(`${prefix}_…`)).toBeVisible();
  await expect(row.getByText(k.status.active)).toBeVisible();
  expect(await page.content()).not.toContain(plaintext);

  // Revoke, with its confirmation.
  await row.getByRole("button", { name: k.revokeLabel.replace("{name}", name) }).click();
  const confirm = page.getByRole("dialog", { name: k.revokeTitle.replace("{name}", name) });
  await confirm.getByRole("button", { name: k.revokeConfirm }).click();
  await expect(confirm).toBeHidden();
  await expect(row.getByText(k.status.revoked)).toBeVisible();
  await expect(row.getByRole("button", { name: k.revoke })).toHaveCount(0);

  // The revoked key no longer works.
  const refused = await listTools(page.request, plaintext);
  expect(refused.status()).toBe(401);
  expect(await refused.json()).toMatchObject({
    jsonrpc: "2.0",
    error: { data: { code: "unauthorized" } },
  });
});
