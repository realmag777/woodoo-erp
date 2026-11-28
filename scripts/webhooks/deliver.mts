// One webhook delivery run (core/webhooks/deliver.ts): hands new outbox events to the webhooks and
// sends what is due. Locally the scheduler is you: run it after the events you want delivered.
// Usage: npm run webhooks:deliver
//
// A system job (DIRECTRICES 2.7, 3.4): "webhooks-deliver", listed in docs/service-role-usage.md.
import { closeDb } from "@/core/db";
import { logger } from "@/core/logger";
import { deliverWebhooks } from "@/core/webhooks/deliver";

try {
  await deliverWebhooks();
} catch (error) {
  logger.error("webhook delivery failed", { error });
  process.exitCode = 1;
} finally {
  await closeDb();
}
