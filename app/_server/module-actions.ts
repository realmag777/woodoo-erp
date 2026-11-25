"use server";

// Server action of the module manager (DIRECTRICES 1.7, 1.9, 2.4, 14.3): authenticates
// (requireUser), refuses cross-origin requests, then turns a module on or off as the signed-in
// person; the manager checks the `modules` rights, and the record service and RLS check them again.
import { headers } from "next/headers";

import { isSameOrigin } from "@/core/auth/request";
import { requireUser } from "@/core/auth/session";
import { setModuleEnabledForView, type ModuleToggleState } from "@/core/modules/view";
import { viewContext } from "@/core/views/format";

import { getEngine } from "./engine";

export async function setModuleEnabledAction(input: {
  id: string;
  enabled: boolean;
}): Promise<ModuleToggleState> {
  const { actor } = await requireUser();
  const context = await viewContext();
  if (!isSameOrigin(await headers()))
    return { status: "error", message: context.t("views.errors.generic") };
  return setModuleEnabledForView(await getEngine(), actor, input, context);
}
