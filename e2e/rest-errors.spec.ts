// REST refusals of a database guard against the production build (user testing round 1, Testing of
// task A): a write the database refuses — a confirmed order's header, a customer that does not
// exist — answers a 4xx JSON error with the reason, never 500 `internal`. The build matters: there
// the driver's error class could come from another chunk, and the refusal was not recognised.
import { createHash, randomBytes } from "node:crypto";

import { expect, test } from "@playwright/test";
import postgres from "postgres";

import { closeHelpers, demoUser } from "./helpers/auth";
import { requireEnv } from "./helpers/env";
import {
  closeSalesDb,
  removeSalesRows,
  seedCustomer,
  seedDraftOrder,
  seedSaleProduct,
} from "./helpers/sales";
import { runTag } from "./helpers/users";

const tag = runTag();
const sql = postgres(requireEnv("DATABASE_URL"), { prepare: false, max: 1, onnotice: () => {} });
const base62 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const randomText = (length: number) =>
  [...randomBytes(length)].map((byte) => base62[byte % 62]).join("");

/** A REST key of the demo manager that writes orders (a system write); its plaintext. */
async function restKey(): Promise<string> {
  const prefix = randomText(8);
  const body = randomText(43);
  const [owner] = await sql<{ id: string }[]>`
    select id::text from auth.users where email = ${demoUser("manager").email}
  `;
  await sql`
    insert into app.core_access_keys (user_id, type, name, prefix, secret_hash, permissions)
    values (${(owner as { id: string }).id}::uuid, 'rest', ${`Guardas ${tag}`}, ${prefix},
      ${createHash("sha256").update(body, "utf8").digest()},
      ${sql.json({ models: { "sales.order": "write" } })})
  `;
  return `wd_rest_${prefix}_${body}`;
}

test.afterAll(async () => {
  await sql`delete from app.core_access_keys where name like ${`%${tag}%`}`;
  await sql.end({ timeout: 5 });
  await removeSalesRows(tag);
  await closeSalesDb();
  await closeHelpers();
});

test("a guard's refusal is a JSON error with its reason, not a server error", async ({
  playwright,
  baseURL,
}) => {
  const customer = await seedCustomer(`${tag} Viveros La Huerta S.L.`, "B46765432");
  const productId = await seedSaleProduct(`${tag} Caja de herramientas`, {
    price: 3290,
    tax: "iva21",
    stock: 10,
  });
  const draft = await seedDraftOrder(customer, {
    productId,
    description: `${tag} Caja de herramientas`,
    quantity: "1",
    price: 3290,
  });
  const confirmed = await seedDraftOrder(customer, {
    productId,
    description: `${tag} Caja de herramientas`,
    quantity: "1",
    price: 3290,
  });
  await sql.begin(async (tx) => {
    await tx`select set_config('app.actor_type', 'system', true)`;
    await tx`update app.sales_orders set status = 'confirmed', confirmed_at = now()
      where id = ${confirmed.orderId}::uuid`;
  });

  const api = await playwright.request.newContext({
    baseURL: baseURL as string,
    extraHTTPHeaders: { authorization: `Bearer ${await restKey()}` },
  });
  try {
    const locked = await api.patch(`/api/v1/sales/orders/${confirmed.orderId}`, {
      data: { notes: "Cambio tardío" },
    });
    expect([409, 422]).toContain(locked.status());
    const lockedBody = (await locked.json()) as { error: { code: string; message: string } };
    expect(lockedBody.error.code).not.toBe("internal");
    expect(JSON.stringify(lockedBody)).toMatch(/order|pedido/i);

    const missing = await api.patch(`/api/v1/sales/orders/${draft.orderId}`, {
      data: { customer: "6a1f1000-0000-4000-8000-0000000000ff" },
    });
    expect([409, 422]).toContain(missing.status());
    expect(((await missing.json()) as { error: { code: string } }).error.code).not.toBe("internal");
  } finally {
    await api.dispose();
  }
});
