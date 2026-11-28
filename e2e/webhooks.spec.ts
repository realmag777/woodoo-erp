// Webhooks end to end (stage 8b, DIRECTRICES 10.5, acceptance 5): an admin creates a webhook to a
// local test receiver (127.0.0.1:3390, allow-listed by WEBHOOK_ALLOW_HOSTS outside production)
// on Settings > Webhooks — an empty URL first (wrong input) — and copies its secret; an order of
// the run is confirmed through the REST API; the delivery route runs (as the scheduler would);
// the receiver gets a signed `sales.order.confirmed`, checked with the documented algorithm, and
// the delivery log shows it delivered. Everything the run created is removed afterwards.
import { createHmac } from "node:crypto";
import { createServer, type Server } from "node:http";

import { expect, test, type APIRequestContext } from "@playwright/test";
import postgres from "postgres";

import es from "../messages/es.json";

import { closeHelpers, demoUser, signIn } from "./helpers/auth";
import { requireEnv } from "./helpers/env";
import { closeSalesDb, removeSalesRows, seedCustomer, seedSaleProduct } from "./helpers/sales";
import { runTag } from "./helpers/users";

const w = es.webhooks;
const k = es.keys;
const tag = runTag();
const RECEIVER_PORT = 3390;
const hookPath = `/hook-${tag}`;

interface Received {
  readonly headers: Record<string, string | string[] | undefined>;
  readonly body: string;
}

const received: Received[] = [];
let server: Server;

test.beforeAll(async () => {
  server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk: Buffer) => (body += chunk.toString("utf8")));
    request.on("end", () => {
      if (request.url === hookPath) received.push({ headers: request.headers, body });
      response.writeHead(204).end();
    });
  });
  await new Promise<void>((resolve) => server.listen(RECEIVER_PORT, "127.0.0.1", resolve));
});

test.afterAll(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  const sql = postgres(requireEnv("DATABASE_URL"), { prepare: false, max: 1, onnotice: () => {} });
  await sql.begin(async (tx) => {
    await tx`select set_config('app.actor_type', 'system', true)`;
    // Its deliveries go with it.
    await tx`delete from app.core_webhooks where url like ${`%${tag}%`}`;
    await tx`delete from app.core_access_keys where name like ${`%${tag}%`}`;
  });
  await sql.end({ timeout: 5 });
  await removeSalesRows(tag);
  await closeSalesDb();
  await closeHelpers();
});

/** A module action through REST: preview, then apply with the token and the exact count. */
async function act(request: APIRequestContext, key: string, name: string, body: object) {
  const headers = { authorization: `Bearer ${key}` };
  const preview = await request.post(`/api/v1/actions/${name}`, { headers, data: body });
  expect(preview.status()).toBe(200);
  const data = ((await preview.json()) as { data: { token: string; count: number } }).data;
  const applied = await request.post("/api/v1/operations/apply", {
    headers,
    data: { token: data.token, count: data.count },
  });
  expect(applied.status()).toBe(200);
  return (await applied.json()) as {
    data: { status: string; written: { model: string; id: string }[] };
  };
}

test("a confirmed order reaches the webhook's receiver, signed", async ({ page }) => {
  test.setTimeout(120_000);
  await signIn(page, demoUser("admin"));

  // The webhook, on its Settings page.
  await page.goto("/settings/webhooks");
  await expect(page.getByRole("heading", { level: 1, name: w.title })).toBeVisible();
  await page.getByRole("button", { name: w.new }).click();
  const dialog = page.getByRole("dialog", { name: w.create.title });
  await dialog.getByRole("button", { name: w.create.submit }).click();
  await expect(dialog.getByText(w.errors.url)).toBeVisible();
  await dialog
    .getByRole("textbox", { name: w.create.url })
    .fill(`http://127.0.0.1:${RECEIVER_PORT}${hookPath}`);
  await dialog.getByRole("checkbox", { name: "sales.order.confirmed" }).click();
  await dialog.getByRole("button", { name: w.create.submit }).click();
  const shown = page.getByRole("dialog", { name: w.secret.title });
  const secret = await shown.getByRole("textbox", { name: w.secret.label }).inputValue();
  expect(secret).toMatch(/^whsec_/);
  await shown.getByRole("button", { name: w.secret.done }).click();
  await expect(page.getByRole("listitem").filter({ hasText: hookPath })).toBeVisible();

  // A REST key with the admin's rights and the module actions.
  await page.goto("/settings/access-keys?type=rest");
  await page.getByRole("button", { name: k.new }).click();
  const keyDialog = page.getByRole("dialog", { name: k.rest.createTitle });
  await keyDialog.getByRole("textbox", { name: k.create.name }).fill(`Webhooks ${tag}`);
  await keyDialog.getByRole("combobox", { name: k.create.preset }).click();
  await page.getByRole("option", { name: k.create.presets.role }).click();
  await keyDialog.getByRole("button", { name: k.create.submit }).click();
  const keyShown = page.getByRole("dialog", { name: k.created.title });
  const key = await keyShown.getByRole("textbox", { name: k.created.label }).inputValue();
  await keyShown.getByRole("button", { name: k.created.done }).click();

  // An order of this run's customer and product, created and confirmed.
  const customer = await seedCustomer(`Cliente webhook ${tag}`, "B46765432");
  const product = await seedSaleProduct(`Producto webhook ${tag}`, {
    price: 1250,
    tax: "iva21",
    stock: 5,
  });
  const quotation = await act(page.request, key, "sales_quotation_create", {
    customer,
    lines: [{ product, quantity: 2 }],
  });
  const orderId = quotation.data.written.find((item) => item.model === "sales.order")?.id;
  expect(orderId).toBeDefined();
  expect(
    (await act(page.request, key, "sales_order_confirm", { order_id: orderId })).data.status,
  ).toBe("applied");

  // The scheduler's call: only with the shared secret.
  const refused = await page.request.post("/api/internal/webhooks/deliver");
  expect(refused.status()).toBe(401);
  const run = await page.request.post("/api/internal/webhooks/deliver", {
    headers: { "x-woodoo-delivery-secret": requireEnv("WEBHOOK_DELIVERY_SECRET") },
  });
  expect(run.status()).toBe(200);

  // Orders other specs confirm at the same moment may arrive too: this run's is the one with its id.
  const ours = () => received.find((entry) => entry.body.includes(String(orderId)));
  await expect.poll(() => ours() !== undefined).toBe(true);
  const request = ours() as Received;
  expect(request.headers["x-woodoo-event"]).toBe("sales.order.confirmed");
  const body = JSON.parse(request.body) as { event: string; data: Record<string, unknown> };
  expect(body.event).toBe("sales.order.confirmed");
  // The receiver's check (README "Webhooks").
  const parts = Object.fromEntries(
    String(request.headers["x-woodoo-signature"])
      .split(",")
      .map((part) => part.split("=")),
  ) as { t: string; v1: string };
  expect(parts.v1).toBe(
    createHmac("sha256", secret).update(`${parts.t}.${request.body}`).digest("hex"),
  );

  // The delivery log says so.
  await page.goto("/settings/webhooks");
  const row = page.getByRole("row").filter({ hasText: "sales.order.confirmed" }).first();
  await expect(row.getByText(w.log.status.delivered)).toBeVisible();

  // A failed delivery with a long URL (as a real receiver has): at 1280 px the whole log, Retry
  // included, fits its box — nothing to scroll sideways. Made so in the database: the run's
  // webhook and its delivery go in afterAll.
  const sql = postgres(requireEnv("DATABASE_URL"), { prepare: false, max: 1, onnotice: () => {} });
  try {
    await sql.begin(async (tx) => {
      await tx`select set_config('app.actor_type', 'system', true)`;
      await tx`
        update app.core_webhooks
        set url = ${`https://hooks.tienda-albaida.test/woodoo/eventos/pedidos-${tag}${hookPath}`}
        where url like ${`%${hookPath}`}
      `;
      await tx`
        update app.core_webhook_deliveries d
        set status = 'failed', attempts = 6, response_code = 500, error = 'http_error'
        from app.core_webhooks h
        where h.id = d.webhook_id and h.url like ${`%${hookPath}`}
      `;
    });
  } finally {
    await sql.end({ timeout: 5 });
  }
  await page.reload();
  const retry = page.getByRole("button", {
    name: w.log.retryLabel.replace("{event}", "sales.order.confirmed"),
  });
  await expect(retry.first()).toBeVisible();
  const table = page.getByRole("table", { name: w.log.title });
  const fits = await table.evaluate((element) => {
    const box = element.parentElement as HTMLElement;
    return { table: element.scrollWidth, box: box.clientWidth };
  });
  if ((page.viewportSize()?.width ?? 0) >= 1280) expect(fits.table).toBeLessThanOrEqual(fits.box);
});
