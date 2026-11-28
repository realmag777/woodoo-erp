// Webhooks (DIRECTRICES 10.5, 14.4): admins (the `settings` capability) subscribe an https URL to
// events of the enabled modules, see the signing secret once, turn a webhook off or delete it,
// and read the delivery log with a retry for failed deliveries. Everyone else gets the
// permission-denied state.
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { requireUser } from "@/core/auth/session";
import { SectionDenied } from "@/core/settings/components/section-header";
import { viewContext } from "@/core/views/format";
import { WebhooksManager } from "@/core/webhooks/components/webhooks-manager";
import { webhooksPageData } from "@/core/webhooks/service";

import { getEngine } from "@/app/_server/engine";
import {
  createWebhookAction,
  deleteWebhookAction,
  retryDeliveryAction,
  setWebhookActiveAction,
} from "@/app/_server/webhook-actions";

export const instant = false;

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("webhooks.title") };
}

export default async function WebhooksPage() {
  const [{ actor }, engine, context] = await Promise.all([
    requireUser(),
    getEngine(),
    viewContext(),
  ]);
  const data = await webhooksPageData(engine, actor, context);
  if (!data) {
    return (
      <SectionDenied
        title={context.t("webhooks.title")}
        deniedTitle={context.t("views.denied.title")}
        deniedText={context.t("views.denied.text")}
      />
    );
  }
  return (
    <WebhooksManager
      data={data}
      create={createWebhookAction}
      setActive={setWebhookActiveAction}
      remove={deleteWebhookAction}
      retry={retryDeliveryAction}
    />
  );
}
