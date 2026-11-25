"use server";

// Server actions of user administration (DIRECTRICES 1.9, 2.4, 14.3): each authenticates
// (requireUser), refuses cross-origin requests, then runs the core logic as the signed-in person;
// the service checks the `users` rights, and the record service and RLS check them again. The site's origin for e-mail links comes from the verified Origin.
import { headers } from "next/headers";

import { requestOrigin } from "@/core/auth/request";
import { requireUser } from "@/core/auth/session";
import {
  createUserForView,
  sendPasswordResetForView,
  setUserActiveForView,
} from "@/core/users/view";
import type { CreateUserState, UserActionState } from "@/core/users/view-types";
import { viewContext } from "@/core/views/format";

import { getEngine } from "./engine";

async function originOf(): Promise<string | null> {
  return requestOrigin(await headers());
}

export async function createUserAction(input: unknown): Promise<CreateUserState> {
  const { actor } = await requireUser();
  const context = await viewContext();
  const origin = await originOf();
  if (!origin)
    return { status: "error", message: context.t("views.errors.generic"), at: Date.now() };
  return createUserForView(await getEngine(), actor, input, origin, context);
}

export async function setUserActiveAction(
  userId: string,
  active: boolean,
): Promise<UserActionState> {
  const { actor } = await requireUser();
  const context = await viewContext();
  if (!(await originOf())) return { status: "error", message: context.t("views.errors.generic") };
  return setUserActiveForView(await getEngine(), actor, userId, active === true, context);
}

export async function sendPasswordResetAction(userId: string): Promise<UserActionState> {
  const { actor } = await requireUser();
  const context = await viewContext();
  const origin = await originOf();
  if (!origin) return { status: "error", message: context.t("views.errors.generic") };
  return sendPasswordResetForView(await getEngine(), actor, userId, origin, context);
}
