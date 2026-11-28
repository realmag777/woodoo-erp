// The delivery route `/api/internal/webhooks/deliver` (DIRECTRICES 10.5): called every minute by
// the scheduler (pg_cron + pg_net in the cloud, stage 10), never by people. It takes no cookie or
// key: only the shared secret of WEBHOOK_DELIVERY_SECRET in the header below, compared in constant
// time. Without the variable the route is off (503).
import "server-only";

import { timingSafeEqual } from "node:crypto";

import { logger } from "../logger";

import { deliverWebhooks, type DeliverOptions } from "./deliver";

export const DELIVERY_HEADER_NAME = "x-woodoo-delivery-secret";

function matches(given: string | null, expected: string): boolean {
  if (given === null) return false;
  const a = Buffer.from(given, "utf8");
  const b = Buffer.from(expected, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

const answer = (status: number, code: string) =>
  Response.json({ error: { code } }, { status, headers: { "Cache-Control": "no-store" } });

export async function handleDeliveryRequest(
  request: Request,
  options: DeliverOptions = {},
  expected = process.env.WEBHOOK_DELIVERY_SECRET,
): Promise<Response> {
  if (request.method !== "POST") return answer(405, "method_not_allowed");
  if (!expected || expected.length < 32) return answer(503, "not_configured");
  if (!matches(request.headers.get(DELIVERY_HEADER_NAME), expected)) {
    return answer(401, "unauthorized");
  }
  try {
    const summary = await deliverWebhooks(options);
    return Response.json({ data: summary }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    logger.error("webhook delivery failed", { error });
    return answer(500, "internal");
  }
}
