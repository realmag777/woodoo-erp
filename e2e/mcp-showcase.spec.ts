// The custom fields showcase end to end (stage 7b, SPEC "Custom fields without code"): an MCP key
// made on the keys page ("Igual que mi rol"), then — as an AI client would, over /api/mcp — "Add a
// field 'Talla' (S, M, L, XL) to products and set it to M for all T-shirts": custom_fields_create
// → apply → bulk_preview over the category Camisetas → apply. The field then shows on a T-shirt's
// page with M, at once. The run's field, its values and its key are removed afterwards.
import { expect, test, type APIRequestContext } from "@playwright/test";
import postgres from "postgres";

import es from "../messages/es.json";

import { closeHelpers, demoUser, signIn } from "./helpers/auth";
import { requireEnv } from "./helpers/env";
import { runTag } from "./helpers/users";

const k = es.keys;
const tag = runTag();
const fieldKey = `talla_${tag}`;
const label = `Talla ${tag}`;
// Seeded by the inventory module (modules/inventory/seed.mts): the category and a T-shirt.
const shirtsCategory = "7b2f0000-0000-4000-8000-000000000004";
const basicShirt = "7b3f0000-0000-4000-8000-000000000013";

test.afterAll(async () => {
  const sql = postgres(requireEnv("DATABASE_URL"), { prepare: false, max: 1, onnotice: () => {} });
  await sql.begin(async (tx) => {
    await tx`select set_config('app.actor_type', 'system', true)`;
    await tx`update app.inventory_products set custom = custom - ${fieldKey} where custom ? ${fieldKey}`;
    await tx`delete from app.core_custom_fields where key = ${fieldKey}`;
  });
  await sql`delete from app.core_access_keys where name like ${`%${tag}%`}`;
  await sql.end({ timeout: 5 });
  await closeHelpers();
});

let id = 0;
/** One tools/call over /api/mcp; the tool's JSON answer. */
async function call(request: APIRequestContext, key: string, name: string, args: object) {
  const response = await request.post("/api/mcp", {
    headers: {
      authorization: `Bearer ${key}`,
      accept: "application/json, text/event-stream",
      "content-type": "application/json",
    },
    data: { jsonrpc: "2.0", id: ++id, method: "tools/call", params: { name, arguments: args } },
  });
  expect(response.status()).toBe(200);
  const body = (await response.json()) as { result: { content: { text: string }[] } };
  return JSON.parse(body.result.content[0]?.text ?? "{}") as Record<string, unknown>;
}

async function previewThenApply(
  request: APIRequestContext,
  key: string,
  name: string,
  args: object,
): Promise<void> {
  const preview = await call(request, key, name, args);
  expect(preview.status).toBe("preview");
  const applied = await call(request, key, "apply", {
    confirmation_token: preview.confirmation_token,
    count: preview.count,
  });
  expect(applied.status).toBe("applied");
}

test("an AI adds 'Talla' to products and sets M on every T-shirt; the page shows it", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await signIn(page, demoUser("admin"));
  await page.goto("/settings/access-keys?type=mcp");
  await page.getByRole("button", { name: k.new }).click();
  const dialog = page.getByRole("dialog", { name: k.create.title });
  await dialog.getByRole("textbox", { name: k.create.name }).fill(`Escaparate ${tag}`);
  await dialog.getByRole("combobox", { name: k.create.preset }).click();
  await page.getByRole("option", { name: k.create.presets.role }).click();
  await dialog.getByRole("button", { name: k.create.submit }).click();
  const shown = page.getByRole("dialog", { name: k.created.title });
  const key = await shown.getByRole("textbox", { name: k.created.label }).inputValue();
  await shown.getByRole("button", { name: k.created.done }).click();

  await previewThenApply(page.request, key, "custom_fields_create", {
    model: "inventory.product",
    key: fieldKey,
    type: "choice",
    labels: { es: label, en: label },
    options: ["s", "m", "l", "xl"].map((value) => ({
      value,
      labels: { es: value.toUpperCase(), en: value.toUpperCase() },
    })),
  });
  await previewThenApply(page.request, key, "bulk_preview", {
    model: "inventory.product",
    filters: [{ field: "category", operator: "in", values: [shirtsCategory] }],
    operation: { op: "set", field: fieldKey, value: "m" },
  });

  await page.goto(`/inventory/products/${basicShirt}`);
  const field = page.locator(`[data-field-key="${fieldKey}"]`);
  await expect(field.getByText(label)).toBeVisible();
  await expect(field).toContainText("M");
});
