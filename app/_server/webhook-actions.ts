"use server";

// Server actions of the Webhooks page (DIRECTRICES 2.4, 14.3): each authenticates (requireUser),
// refuses cross-origin requests, then acts as the signed-in person; the service checks the
// `settings` capability and RLS checks it again.
import { headers } from "next/headers";

import { isSameOrigin } from "@/core/auth/request";
import { requireUser } from "@/core/auth/session";
import { viewContext } from "@/core/views/format";
import {
  createWebhook,
  deleteWebhook,
  retryDelivery,
  setWebhookActive,
} from "@/core/webhooks/service";
import type { CreateWebhookState, WebhookActionState } from "@/core/webhooks/types";

import { getEngine } from "./engine";

async function caller() {
  const [{ actor }, context, list] = await Promise.all([requireUser(), viewContext(), headers()]);
  return { actor, context, sameOrigin: isSameOrigin(list) };
}

const refused = (message: string) => ({ status: "error" as const, message });

export async function createWebhookAction(input: unknown): Promise<CreateWebhookState> {
  const { actor, context, sameOrigin } = await caller();
  if (!sameOrigin) return refused(context.t("webhooks.errors.forbidden"));
  return createWebhook(await getEngine(), actor, input, context);
}

export async function setWebhookActiveAction(
  id: unknown,
  active: boolean,
): Promise<WebhookActionState> {
  const { actor, context, sameOrigin } = await caller();
  if (!sameOrigin) return refused(context.t("webhooks.errors.forbidden"));
  return setWebhookActive(actor, id, active === true, context);
}

export async function deleteWebhookAction(id: unknown): Promise<WebhookActionState> {
  const { actor, context, sameOrigin } = await caller();
  if (!sameOrigin) return refused(context.t("webhooks.errors.forbidden"));
  return deleteWebhook(actor, id, context);
}

export async function retryDeliveryAction(id: unknown): Promise<WebhookActionState> {
  const { actor, context, sameOrigin } = await caller();
  if (!sameOrigin) return refused(context.t("webhooks.errors.forbidden"));
  return retryDelivery(actor, id, context);
}
