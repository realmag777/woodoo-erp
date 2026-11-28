// Webhook delivery (DIRECTRICES 10.5, 14.4, 2.7): a system job (`webhooks-deliver`, no acting
// user — docs/service-role-usage.md) run every minute by the delivery route (pg_cron in the
// cloud, stage 10) or by `npm run webhooks:deliver` locally.
// 1. Fan-out: every new deliverable outbox event (an event an enabled module lists in its
//    `webhookEvents`) becomes one pending delivery per active webhook subscribed to it; the
//    outbox row is then marked handed over. Events before a webhook existed are not sent to it.
// 2. Due deliveries are claimed (a 10 min lease, so two runs never send the same one), signed and
//    POSTed (send.ts: SSRF check at connection time, 5 s, 64 KB, no redirects); a 2xx marks them
//    delivered, anything else schedules the next retry or marks them failed (schedule.ts).
import "server-only";

import { withSystem } from "../db";
import { logger } from "../logger";

import { afterFailure } from "./schedule";
import { decryptSecret, SIGNATURE_HEADER, signatureHeader } from "./secret";
import { sendWebhook, type SendResult } from "./send";
import { targetPolicy, type Resolver, type WebhookTargetPolicy } from "./ssrf";

const FAN_OUT_BATCH = 500;
const SEND_BATCH = 20;

export interface DeliverOptions {
  readonly policy?: WebhookTargetPolicy;
  readonly resolver?: Resolver;
  readonly timeoutMs?: number;
}

export interface DeliverSummary {
  /** Outbox events handed over to the webhooks. */
  readonly events: number;
  /** Deliveries attempted in this run, and how they ended. */
  readonly attempted: number;
  readonly delivered: number;
  readonly retrying: number;
  readonly failed: number;
}

interface Claimed {
  id: string;
  event: string;
  attempts: number;
  url: string;
  secret_encrypted: Uint8Array;
  payload: unknown;
  created_at: Date;
}

/** The body of a delivery: the same for every attempt (its signature has a new timestamp). */
export function deliveryBody(claimed: Pick<Claimed, "id" | "event" | "payload" | "created_at">) {
  return JSON.stringify({
    id: claimed.id,
    event: claimed.event,
    created_at: claimed.created_at.toISOString(),
    data: claimed.payload,
  });
}

async function fanOut(): Promise<number> {
  return withSystem("webhooks-deliver", async (tx) => {
    const due = await tx<{ id: string }[]>`
      select id::text from app.core_event_outbox
      where deliverable and delivered_at is null
      order by id
      limit ${FAN_OUT_BATCH}
      for update skip locked
    `;
    if (due.length === 0) return 0;
    const ids = due.map((row) => row.id);
    await tx`
      insert into app.core_webhook_deliveries (webhook_id, outbox_id, event)
      select w.id, o.id, o.event
      from app.core_event_outbox o
      join app.core_webhooks w on w.active and o.event = any(w.events)
      where o.id = any(${ids}::bigint[])
      on conflict (webhook_id, outbox_id) do nothing
    `;
    await tx`
      update app.core_event_outbox set delivered_at = now() where id = any(${ids}::bigint[])
    `;
    return ids.length;
  });
}

async function claim(): Promise<Claimed[]> {
  return withSystem(
    "webhooks-deliver",
    (tx) => tx<Claimed[]>`
    with due as (
      select d.id from app.core_webhook_deliveries d
      join app.core_webhooks w on w.id = d.webhook_id and w.active
      where d.status = 'pending' and d.next_attempt_at <= now()
      order by d.next_attempt_at
      limit ${SEND_BATCH}
      for update of d skip locked
    )
    update app.core_webhook_deliveries d
    set next_attempt_at = now() + interval '10 minutes'
    from due, app.core_webhooks w, app.core_event_outbox o
    where d.id = due.id and w.id = d.webhook_id and o.id = d.outbox_id
    returning d.id::text, d.event, d.attempts, w.url, w.secret_encrypted, o.payload, o.created_at
  `,
  );
}

async function record(
  claimed: Claimed,
  result: SendResult,
): Promise<"delivered" | "pending" | "failed"> {
  const attempts = claimed.attempts + 1;
  const next = result.ok ? null : afterFailure(attempts);
  const status = result.ok ? "delivered" : (next?.status ?? "failed");
  const retryIn = next?.status === "pending" ? next.retryInSeconds : 0;
  await withSystem(
    "webhooks-deliver",
    (tx) => tx`
    update app.core_webhook_deliveries set
      status = ${status},
      attempts = ${attempts},
      last_attempt_at = now(),
      next_attempt_at = now() + make_interval(secs => ${retryIn}),
      response_code = ${result.status},
      response_ms = ${result.ms},
      error = ${result.error},
      delivered_at = ${result.ok ? new Date() : null}
    where id = ${claimed.id}::uuid
  `,
  );
  return status;
}

async function attempt(claimed: Claimed, options: DeliverOptions, policy: WebhookTargetPolicy) {
  let secret: string;
  try {
    secret = decryptSecret(claimed.secret_encrypted);
  } catch {
    // WEBHOOK_SECRET_KEY changed since the webhook was created: it cannot be signed.
    return record(claimed, { ok: false, status: null, ms: 0, error: "secret_unreadable" });
  }
  const body = deliveryBody(claimed);
  const result = await sendWebhook(
    claimed.url,
    body,
    {
      "Content-Type": "application/json",
      "User-Agent": "WooDoo-Webhooks/1.0",
      "X-WooDoo-Event": claimed.event,
      "X-WooDoo-Delivery": claimed.id,
      [SIGNATURE_HEADER]: signatureHeader(secret, Math.floor(Date.now() / 1000), body),
    },
    {
      policy,
      ...(options.resolver ? { resolver: options.resolver } : {}),
      ...(options.timeoutMs ? { timeoutMs: options.timeoutMs } : {}),
    },
  );
  return record(claimed, result);
}

/** One run: hand over new events, then send what is due. */
export async function deliverWebhooks(options: DeliverOptions = {}): Promise<DeliverSummary> {
  const policy = options.policy ?? targetPolicy();
  const events = await fanOut();
  const claimed = await claim();
  const outcomes = await Promise.all(claimed.map((one) => attempt(one, options, policy)));
  const summary = {
    events,
    attempted: claimed.length,
    delivered: outcomes.filter((status) => status === "delivered").length,
    retrying: outcomes.filter((status) => status === "pending").length,
    failed: outcomes.filter((status) => status === "failed").length,
  };
  // Counts only: never a URL, a payload or a secret (14.9).
  logger.info("webhooks delivered", summary);
  return summary;
}
