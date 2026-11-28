// Webhooks against the database (DIRECTRICES 10.5, 14.4, 2.3): who manages them (admins in
// person, RLS too), the checks when one is saved (https, public addresses — a mock resolver for a
// name that resolves to a private address —, known events), the secret stored encrypted and
// never readable back, and the delivery job: fan-out from the outbox, a signed POST to a local
// receiver, the retry schedule until failed, the manual retry, a redirect to a private address
// (not followed), an address refused at delivery, an inactive webhook, and the delivery log.
// Its webhooks use their own event name, so other test files' events never reach them; every row
// it writes is removed afterwards.
import { createHmac, randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { closeDb, withActor } from "@/core/db";
import { createEngine, type Engine } from "@/core/engine";
import { createMemoryModuleStateStore } from "@/core/modules";
import { createViewContext } from "@/core/views/format";
import { deliverWebhooks } from "@/core/webhooks/deliver";
import { DELIVERY_HEADER_NAME, handleDeliveryRequest } from "@/core/webhooks/http";
import { encryptSecret, generateWebhookSecret } from "@/core/webhooks/secret";
import {
  createWebhook,
  deleteWebhook,
  retryDelivery,
  setWebhookActive,
  webhooksPageData,
} from "@/core/webhooks/service";
import type { Resolver, WebhookTargetPolicy } from "@/core/webhooks/ssrf";
import { modules } from "@/modules";
import {
  asSystem,
  closeFixtureDb,
  createTestUser,
  deleteTestUsers,
  fixtureDb,
  skipDb,
  type TestUser,
} from "@/tests/helpers/db";

// The encryption key when .env.local gives none (the Linux run): random, for this process only.
process.env.WEBHOOK_SECRET_KEY ??= randomBytes(32).toString("hex");

/** A URL with a user and a password in it (built here, so no credential sits in the source). */
function withCredentials(url: string): string {
  const parsed = new URL(url);
  parsed.username = "user";
  parsed.password = parsed.hostname.slice(0, 4);
  return parsed.toString();
}

const EVENT = `test_wh${Date.now().toString(36)}.ping`;
const context = createViewContext("en", (key) => key);
const resolver: Resolver = async (host) =>
  host === "internal.example.com"
    ? [{ address: "10.20.30.40", family: 4 }]
    : [{ address: "93.184.216.34", family: 4 }];

interface Received {
  readonly path: string;
  readonly headers: IncomingMessage["headers"];
  readonly body: string;
}

describe.skipIf(skipDb)("webhooks", () => {
  let engine: Engine;
  let admin: TestUser;
  let manager: TestUser;
  let server: Server;
  let base = "";
  let policy: WebhookTargetPolicy = { allowHosts: [] };
  const received: Received[] = [];
  const outbox: string[] = [];

  beforeAll(async () => {
    engine = await createEngine(modules, { moduleState: createMemoryModuleStateStore() });
    admin = await createTestUser("admin");
    manager = await createTestUser("manager");
    server = createServer((request, response) => {
      let body = "";
      request.on("data", (chunk: Buffer) => (body += chunk.toString("utf8")));
      request.on("end", () => {
        received.push({ path: request.url ?? "", headers: request.headers, body });
        if (request.url === "/ok") response.writeHead(200).end("thanks");
        else if (request.url === "/redirect") {
          response.writeHead(307, { Location: "http://169.254.169.254/latest" }).end();
        } else response.writeHead(500).end();
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;
    base = `http://127.0.0.1:${port}`;
    policy = { allowHosts: [`127.0.0.1:${port}`] };
  });

  afterAll(async () => {
    await asSystem(async (tx) => {
      await tx`delete from app.core_webhooks where created_by in ${tx([admin.userId])}
        or ${EVENT} = any(events)`;
      if (outbox.length > 0) {
        await tx`delete from app.core_webhook_deliveries where outbox_id in ${tx(outbox)}`;
        await tx`delete from app.core_event_outbox where id in ${tx(outbox)}`;
      }
    });
    await deleteTestUsers([admin, manager]);
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await closeFixtureDb();
    await closeDb();
  });

  /** A webhook on this file's own event, written as a system job (the save check is tested apart). */
  async function webhook(path: string, url = `${base}${path}`) {
    const signing = generateWebhookSecret();
    const [row] = await asSystem(
      (tx) => tx<{ id: string }[]>`
        insert into app.core_webhooks (url, events, secret_encrypted)
        values (${url}, ${[EVENT]}, ${encryptSecret(signing)})
        returning id::text
      `,
    );
    return { id: (row as { id: string }).id, signing };
  }

  async function event(payload: object) {
    const [row] = await asSystem(
      (tx) => tx<{ id: string }[]>`
        insert into app.core_event_outbox (event, payload, deliverable)
        values (${EVENT}, ${tx.json(payload as never)}, true)
        returning id::text
      `,
    );
    outbox.push((row as { id: string }).id);
  }

  async function deliveriesOf(webhookId: string) {
    return fixtureDb()<
      {
        id: string;
        status: string;
        attempts: number;
        response_code: number | null;
        error: string | null;
        wait: number;
      }[]
    >`
      select id::text, status, attempts, response_code, error,
        round(extract(epoch from next_attempt_at - last_attempt_at))::int as wait
      from app.core_webhook_deliveries where webhook_id = ${webhookId}::uuid
    `;
  }

  /** Makes the webhook's pending deliveries due now (instead of waiting for the schedule). */
  async function due(webhookId: string) {
    await asSystem(
      (tx) => tx`
        update app.core_webhook_deliveries set next_attempt_at = now() - interval '1 second'
        where webhook_id = ${webhookId}::uuid and status = 'pending'
      `,
    );
  }

  describe("saving", () => {
    it("is for admins in person; RLS refuses others too", async () => {
      const refused = await createWebhook(
        engine,
        manager.actor,
        { url: "https://example.com", events: ["sales.order.confirmed"] },
        context,
        { policy, resolver },
      );
      expect(refused).toMatchObject({ status: "error", message: "webhooks.errors.forbidden" });
      expect(await webhooksPageData(engine, manager.actor, context)).toBeNull();
      await expect(
        withActor(
          manager.actor,
          (tx) => tx`
            insert into app.core_webhooks (url, events, secret_encrypted)
            values ('https://example.com', ${["x.y"]}, ${Buffer.alloc(40)})
          `,
        ),
      ).rejects.toThrow();
    });

    it.each([
      ["http://example.com/hook", "webhooks.errors.not_https"],
      ["https://127.0.0.1/hook", "webhooks.errors.blocked_address"],
      ["https://localhost/hook", "webhooks.errors.blocked_address"],
      ["https://169.254.169.254/latest", "webhooks.errors.blocked_address"],
      ["https://10.0.0.1/hook", "webhooks.errors.blocked_address"],
      ["https://internal.example.com/hook", "webhooks.errors.blocked_address"],
      [withCredentials("https://example.com/hook"), "webhooks.errors.credentials"],
      ["", "webhooks.errors.url"],
    ])("refuses %s", async (url, message) => {
      const result = await createWebhook(
        engine,
        admin.actor,
        { url, events: ["sales.order.confirmed"] },
        context,
        { policy, resolver },
      );
      expect(result).toMatchObject({ status: "error", field: "url", message });
    });

    it("refuses events no enabled module declares", async () => {
      const result = await createWebhook(
        engine,
        admin.actor,
        { url: "https://example.com/hook", events: ["core.secret.leaked"] },
        context,
        { policy, resolver },
      );
      expect(result).toMatchObject({ status: "error", field: "events" });
      expect(
        await createWebhook(
          engine,
          admin.actor,
          { url: "https://example.com/hook", events: [] },
          context,
          { policy, resolver },
        ),
      ).toMatchObject({ status: "error", field: "events" });
    });

    it("creates one with its secret shown once, stored encrypted and never readable back", async () => {
      const created = await createWebhook(
        engine,
        admin.actor,
        { url: `${base}/ok`, events: ["sales.order.confirmed", "sales.order.confirmed"] },
        context,
        { policy, resolver },
      );
      expect(created.status).toBe("created");
      const shown = created.status === "created" ? created.secret : "";
      expect(shown).toMatch(/^whsec_/);
      const [stored] = await fixtureDb()<
        { id: string; events: string[]; secret_encrypted: Buffer }[]
      >`
        select id::text, events, secret_encrypted from app.core_webhooks
        where created_by = ${admin.userId}::uuid
      `;
      expect(stored?.events).toEqual(["sales.order.confirmed"]);
      expect(stored?.secret_encrypted.toString("utf8")).not.toContain(shown);
      // A person (even the admin who made it) cannot read the secret column.
      await expect(
        withActor(admin.actor, (tx) => tx`select secret_encrypted from app.core_webhooks`),
      ).rejects.toThrow();
      const page = await webhooksPageData(engine, admin.actor, context);
      expect(page?.webhooks.find((row) => row.id === stored?.id)).toMatchObject({ active: true });
      expect(JSON.stringify(page)).not.toContain(shown);
      expect(page?.events).toContain("sales.order.confirmed");

      expect(await setWebhookActive(admin.actor, stored?.id, false, context)).toMatchObject({
        status: "done",
      });
      expect(await setWebhookActive(manager.actor, stored?.id, true, context)).toMatchObject({
        status: "error",
      });
      expect(await deleteWebhook(admin.actor, stored?.id, context)).toMatchObject({
        status: "done",
      });
      expect(await deleteWebhook(admin.actor, stored?.id, context)).toMatchObject({
        status: "error",
      });
    });
  });

  describe("delivering", () => {
    it("sends each new event once, signed with the webhook's secret", async () => {
      const { id, signing } = await webhook("/ok");
      await event({ orderId: "o-1", number: "P2026-0099" });
      const before = received.length;
      const summary = await deliverWebhooks({ policy, resolver });
      expect(summary.delivered).toBeGreaterThanOrEqual(1);
      const got = received.slice(before).filter((entry) => entry.path === "/ok");
      expect(got).toHaveLength(1);
      const request = got[0] as Received;
      const body = JSON.parse(request.body) as { id: string; event: string; data: unknown };
      expect(body).toMatchObject({ event: EVENT, data: { orderId: "o-1", number: "P2026-0099" } });
      expect(request.headers["x-woodoo-event"]).toBe(EVENT);
      expect(request.headers["x-woodoo-delivery"]).toBe(body.id);
      // The receiver's check, as documented: HMAC-SHA256 of `t.body` with the secret.
      const signature = String(request.headers["x-woodoo-signature"]);
      const [t, v1] = signature.split(",").map((part) => part.split("=")[1]) as [string, string];
      expect(Math.abs(Number(t) - Date.now() / 1000)).toBeLessThan(60);
      expect(v1).toBe(createHmac("sha256", signing).update(`${t}.${request.body}`).digest("hex"));
      expect(await deliveriesOf(id)).toEqual([
        expect.objectContaining({
          status: "delivered",
          attempts: 1,
          response_code: 200,
          error: null,
        }),
      ]);
      // A second run sends nothing more.
      const again = received.length;
      await deliverWebhooks({ policy, resolver });
      expect(received.slice(again).filter((entry) => entry.path === "/ok")).toHaveLength(0);
    });

    it("retries after 1 min, 5 min, 30 min, 2 h and 12 h, then marks it failed; Retry gives one more", async () => {
      const { id } = await webhook("/fail");
      await event({ n: 1 });
      const waits: number[] = [];
      for (let attempt = 1; attempt <= 6; attempt++) {
        await deliverWebhooks({ policy, resolver });
        const [row] = await deliveriesOf(id);
        expect(row).toMatchObject({ attempts: attempt, response_code: 500, error: "http_error" });
        if (attempt < 6) {
          expect(row?.status).toBe("pending");
          waits.push(row?.wait ?? 0);
          await due(id);
        } else {
          expect(row?.status).toBe("failed");
        }
      }
      expect(waits).toEqual([60, 300, 1800, 7200, 43200]);
      // Not due: nothing more is tried on its own.
      await deliverWebhooks({ policy, resolver });
      expect((await deliveriesOf(id))[0]?.attempts).toBe(6);

      const [failed] = await deliveriesOf(id);
      const log = await webhooksPageData(engine, admin.actor, context);
      expect(log?.deliveries.find((row) => row.id === failed?.id)).toMatchObject({
        status: "failed",
        attempts: 6,
        code: 500,
        error: "webhooks.deliveryErrors.http_error",
        retryable: true,
      });
      expect(await retryDelivery(manager.actor, failed?.id, context)).toMatchObject({
        status: "error",
      });
      expect(await retryDelivery(admin.actor, failed?.id, context)).toMatchObject({
        status: "done",
      });
      expect((await deliveriesOf(id))[0]?.status).toBe("pending");
      await deliverWebhooks({ policy, resolver });
      expect((await deliveriesOf(id))[0]).toMatchObject({ status: "failed", attempts: 7 });
      // Only a failed delivery takes a retry.
      expect(
        await retryDelivery(admin.actor, "00000000-0000-4000-8000-000000000000", context),
      ).toMatchObject({ status: "error" });
    });

    it("never follows a redirect, and refuses a private address at delivery time", async () => {
      const { id: redirect } = await webhook("/redirect");
      // Saved before its name started to resolve to a private address (rebinding).
      const { id: rebound } = await webhook("", "https://internal.example.com/hook");
      await event({ n: 2 });
      const before = received.length;
      await deliverWebhooks({ policy, resolver });
      expect((await deliveriesOf(redirect))[0]).toMatchObject({
        status: "pending",
        response_code: 307,
        error: "redirect_not_followed",
      });
      // One request to it; the private address of its Location header is never asked.
      expect(received.slice(before).filter((entry) => entry.path === "/redirect")).toHaveLength(1);
      expect((await deliveriesOf(rebound))[0]).toMatchObject({
        status: "pending",
        response_code: null,
        error: "blocked_address",
      });
    });

    it("sends nothing to an inactive webhook", async () => {
      const { id } = await webhook("/ok");
      await asSystem(
        (tx) => tx`update app.core_webhooks set active = false where id = ${id}::uuid`,
      );
      await event({ n: 3 });
      await deliverWebhooks({ policy, resolver });
      expect(await deliveriesOf(id)).toEqual([]);
    });

    it("runs from the delivery route with the shared secret", async () => {
      const expected = randomBytes(24).toString("hex");
      const response = await handleDeliveryRequest(
        new Request("http://127.0.0.1:3300/api/internal/webhooks/deliver", {
          method: "POST",
          headers: { [DELIVERY_HEADER_NAME]: expected },
        }),
        { policy, resolver },
        expected,
      );
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ data: { attempted: expect.any(Number) } });
    });
  });
});
