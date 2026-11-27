"use server";

// Server actions of the access keys page (DIRECTRICES 2.4, 2.6, 14.3): each authenticates
// (requireUser), refuses cross-origin requests, then creates or revokes the signed-in person's
// own key; RLS checks the owner again.
import { headers } from "next/headers";

import { isSameOrigin } from "@/core/auth/request";
import { requireUser } from "@/core/auth/session";
import { createKeyForView, revokeKeyForView } from "@/core/keys/view";
import type { CreateKeyState, RevokeKeyState } from "@/core/keys/view-types";
import { viewContext } from "@/core/views/format";
import { modules } from "@/modules";

import { getEngine } from "./engine";

export async function createKeyAction(input: unknown): Promise<CreateKeyState> {
  const { actor } = await requireUser();
  const context = await viewContext();
  if (!isSameOrigin(await headers())) {
    return { status: "error", message: context.t("keys.errors.generic") };
  }
  return createKeyForView(await getEngine(), actor, input, context, modules);
}

export async function revokeKeyAction(keyId: unknown): Promise<RevokeKeyState> {
  const { actor } = await requireUser();
  const context = await viewContext();
  if (!isSameOrigin(await headers())) {
    return { status: "error", message: context.t("keys.errors.generic") };
  }
  return revokeKeyForView(actor, keyId, context);
}
