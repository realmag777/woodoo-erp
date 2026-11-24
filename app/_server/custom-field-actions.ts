"use server";

// Server actions of the Settings page of custom fields (DIRECTRICES 2.4, 11.6, 14.3): each
// authenticates (requireUser), refuses cross-origin requests, then previews or applies a
// definition change as the signed-in person; the service and RLS check every right again. Undo
// uses the generic undo actions (record-actions.ts).
import { headers } from "next/headers";

import { isSameOrigin } from "@/core/auth/request";
import { requireUser } from "@/core/auth/session";
import { applyCustomFieldForView, previewCustomFieldForView } from "@/core/custom-fields/view";
import type {
  CustomFieldApplyView,
  CustomFieldPreviewView,
  CustomFieldRequest,
} from "@/core/custom-fields/view-types";
import { viewContext } from "@/core/views/format";

import { getEngine } from "./engine";

export async function previewCustomFieldAction(
  request: CustomFieldRequest,
): Promise<CustomFieldPreviewView> {
  const { actor } = await requireUser();
  const context = await viewContext();
  if (!isSameOrigin(await headers())) {
    return { status: "error", message: context.t("views.errors.generic") };
  }
  return previewCustomFieldForView(await getEngine(), actor, request, context);
}

export async function applyCustomFieldAction(input: {
  token: string;
  count: number;
  action: CustomFieldRequest["action"];
}): Promise<CustomFieldApplyView> {
  const { actor } = await requireUser();
  const context = await viewContext();
  if (!isSameOrigin(await headers())) {
    return { status: "error", message: context.t("views.errors.generic") };
  }
  return applyCustomFieldForView(await getEngine(), actor, input, context);
}
