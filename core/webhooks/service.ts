// The server side of Settings > Webhooks (DIRECTRICES 10.5, 14.4, 2.4): a person with the
// `settings` capability (an admin, in person — RLS checks the same) lists, creates, deactivates and
// deletes webhooks and retries a failed delivery. A new webhook's URL is checked like at every
// delivery — https, no user or password, every address of its host public (ssrf.ts) — and its
// events must be ones the enabled modules declare; its secret is answered once and stored
// encrypted. Results are localized for the page.
import "server-only";

import { z } from "zod";

import { withActor, type Actor } from "../db";
import type { Engine } from "../engine";
import { can } from "../permissions/can";
import type { ViewContext } from "../views/format";

import { encryptSecret, generateWebhookSecret } from "./secret";
import {
  isAllowListed,
  systemResolver,
  targetPolicy,
  urlProblem,
  vettedAddresses,
  type Resolver,
  type WebhookTargetPolicy,
} from "./ssrf";
import {
  WEBHOOK_URL_MAX,
  type CreateWebhookState,
  type DeliveryRowView,
  type DeliveryStatus,
  type WebhookActionState,
  type WebhooksPageData,
} from "./types";

const DELIVERY_LOG_ROWS = 50;

export interface WebhookTargetOptions {
  readonly policy?: WebhookTargetPolicy;
  readonly resolver?: Resolver;
}

/** A person with the `settings` capability (keys never: 2.6). */
export async function canManageWebhooks(actor: Actor): Promise<boolean> {
  return actor.kind === "human" && (await can(actor, "settings", "write"));
}

interface DeliveryRow {
  id: string;
  url: string;
  event: string;
  status: DeliveryStatus;
  attempts: number;
  last_attempt_at: Date | null;
  response_code: number | null;
  error: string | null;
}

const errorKeys = new Set([
  "invalid",
  "not_https",
  "credentials",
  "blocked_address",
  "timeout",
  "connection_failed",
  "redirect_not_followed",
  "http_error",
  "secret_unreadable",
]);

function deliveryView(row: DeliveryRow, context: ViewContext): DeliveryRowView {
  return {
    id: row.id,
    url: row.url,
    event: row.event,
    status: row.status,
    attempts: row.attempts,
    lastAttempt: row.last_attempt_at ? context.formatters.dateTime(row.last_attempt_at) : null,
    code: row.response_code,
    error:
      row.error && errorKeys.has(row.error)
        ? context.t(`webhooks.deliveryErrors.${row.error}`)
        : null,
    retryable: row.status === "failed",
  };
}

/** The page's data; null for anyone who may not manage webhooks. */
export async function webhooksPageData(
  engine: Engine,
  actor: Actor,
  context: ViewContext,
): Promise<WebhooksPageData | null> {
  if (!(await canManageWebhooks(actor))) return null;
  return withActor(actor, async (tx) => {
    const webhooks = await tx<
      { id: string; url: string; events: string[]; active: boolean; created_at: Date }[]
    >`
      select id::text, url, events, active, created_at from app.core_webhooks
      order by created_at desc
    `;
    const deliveries = await tx<DeliveryRow[]>`
      select d.id::text, w.url, d.event, d.status, d.attempts, d.last_attempt_at,
        d.response_code, d.error
      from app.core_webhook_deliveries d join app.core_webhooks w on w.id = d.webhook_id
      order by d.created_at desc, d.id
      limit ${DELIVERY_LOG_ROWS}
    `;
    return {
      webhooks: webhooks.map((row) => ({
        id: row.id,
        url: row.url,
        events: row.events,
        active: row.active,
        created: context.formatters.dateTime(row.created_at),
      })),
      deliveries: deliveries.map((row) => deliveryView(row, context)),
      events: [...engine.modules.webhookEvents()].sort(),
    };
  });
}

const createSchema = z.strictObject({
  url: z.string().trim().min(1).max(WEBHOOK_URL_MAX),
  events: z.array(z.string().max(200)).min(1).max(50),
});

/** Creates a webhook; the secret is answered once. */
export async function createWebhook(
  engine: Engine,
  actor: Actor,
  input: unknown,
  context: ViewContext,
  options: WebhookTargetOptions = {},
): Promise<CreateWebhookState> {
  const policy = options.policy ?? targetPolicy();
  if (!(await canManageWebhooks(actor))) {
    return { status: "error", message: context.t("webhooks.errors.forbidden") };
  }
  const parsed = createSchema.safeParse(input);
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path[0] === "events" ? "events" : "url";
    return {
      status: "error",
      field,
      message: context.t(field === "events" ? "webhooks.errors.events" : "webhooks.errors.url"),
    };
  }
  const known = new Set<string>(engine.modules.webhookEvents());
  const events = [...new Set(parsed.data.events)];
  if (events.some((event) => !known.has(event))) {
    return { status: "error", field: "events", message: context.t("webhooks.errors.events") };
  }
  const url = parsed.data.url;
  const problem = urlProblem(url, policy);
  if (problem) {
    return { status: "error", field: "url", message: context.t(`webhooks.errors.${problem}`) };
  }
  const parsedUrl = new URL(url);
  try {
    await vettedAddresses(
      parsedUrl.hostname,
      isAllowListed(parsedUrl, policy),
      options.resolver ?? systemResolver,
    );
  } catch (error) {
    const blocked = (error as { code?: string }).code === "blocked_address";
    return {
      status: "error",
      field: "url",
      message: context.t(
        blocked ? "webhooks.errors.blocked_address" : "webhooks.errors.unresolved",
      ),
    };
  }
  const secret = generateWebhookSecret();
  await withActor(
    actor,
    (tx) => tx`
      insert into app.core_webhooks (url, events, secret_encrypted)
      values (${url}, ${events}, ${encryptSecret(secret)})
    `,
  );
  return { status: "created", secret };
}

const idSchema = z.uuid();

async function change(
  actor: Actor,
  id: unknown,
  context: ViewContext,
  run: (id: string) => Promise<boolean>,
  done: string,
): Promise<WebhookActionState> {
  const parsed = idSchema.safeParse(id);
  if (!parsed.success || !(await canManageWebhooks(actor)) || !(await run(parsed.data))) {
    return { status: "error", message: context.t("webhooks.errors.notFound") };
  }
  return { status: "done", message: context.t(done) };
}

/** Turns a webhook off (nothing is sent; pending deliveries wait) or on again. */
export function setWebhookActive(
  actor: Actor,
  id: unknown,
  active: boolean,
  context: ViewContext,
): Promise<WebhookActionState> {
  return change(
    actor,
    id,
    context,
    async (webhook) =>
      (
        await withActor(
          actor,
          (tx) => tx`
            update app.core_webhooks set active = ${active} where id = ${webhook}::uuid
            returning id
          `,
        )
      ).length === 1,
    active ? "webhooks.activated" : "webhooks.deactivated",
  );
}

/** Deletes a webhook and its delivery log. */
export function deleteWebhook(
  actor: Actor,
  id: unknown,
  context: ViewContext,
): Promise<WebhookActionState> {
  return change(
    actor,
    id,
    context,
    async (webhook) =>
      (
        await withActor(
          actor,
          (tx) => tx`delete from app.core_webhooks where id = ${webhook}::uuid returning id`,
        )
      ).length === 1,
    "webhooks.deleted",
  );
}

/** A failed delivery gets one more attempt at the next run. */
export function retryDelivery(
  actor: Actor,
  id: unknown,
  context: ViewContext,
): Promise<WebhookActionState> {
  return change(
    actor,
    id,
    context,
    async (delivery) => {
      const [row] = await withActor(
        actor,
        (tx) => tx<{ ok: boolean }[]>`select app.webhook_delivery_retry(${delivery}::uuid) as ok`,
      );
      return row?.ok === true;
    },
    "webhooks.retried",
  );
}
